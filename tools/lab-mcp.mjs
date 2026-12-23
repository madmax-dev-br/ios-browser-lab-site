#!/usr/bin/env node
// MCP bridge for the iOS Browser Lab: lets an MCP client (Claude Code, Claude Desktop, Codex, Cursor ...) use the lab page that is open in your browser: screenshots of the
// app's screen or of one element, taps, swipes and typing, the elements on screen and the view hierarchy, ViewModels and other objects of the running app (read-only), the
// Console, the Network log, endpoint mocks and blocked calls, the device settings, installing an .ipa from this computer, and the simctl commands of the page's Terminal.
// A web page cannot accept connections, so this small process sits between them:
//
//   MCP client  --HTTP (address) or stdio (JSON-RPC, MCP)-->  lab-mcp.mjs  <--HTTP on 127.0.0.1 (events + results)--  the lab page (Controls > Extensions > MCP: it connects by itself)
//
//   node lab-mcp.mjs serve                the simple way: stays running and serves MCP over HTTP at http://<host>:<port>/mcp (Streamable HTTP, JSON responses), so the client
//                                         only needs that address (claude mcp add --transport http ios-lab http://127.0.0.1:8791/mcp). --host 127.0.0.1 by default; --host
//                                         0.0.0.0 (or a local IP) also accepts MCP clients from other machines of the network: then ANY machine on the network can drive the lab
//                                         (there is no token) and the traffic is plain HTTP, so use it on networks you trust. The page always reaches the bridge on this machine.
//   node lab-mcp.mjs                      run by the MCP client over stdio: { "mcpServers": { "ios-lab": { "command": "node", "args": ["/path/to/lab-mcp.mjs"] } } }
//   options: --port 8791  --origin <lab origin> (repeatable)  --timeout-ms 60000
//
// No pairing token: the page finds the bridge on its default address and connects by itself (page/mcp/mcp-link.mjs). Every tool call is answered by the page, with what the page
// shows at that moment; the bridge stores nothing. Two tools read or write files here, and only the paths written in the MCP client's own call, only for the length of that call,
// under an id of 128 random bits: install_app and `simctl install booted <file>` offer that file to the page (GET /file/<id>, same origin check), and
// `simctl io booted screenshot <file>` writes the image the page posts (POST /file/<id>). Safety: it listens on 127.0.0.1 only by default (other machines cannot reach it); the
// page's requests must come from one of the allowed origins (a local copy of the page by default; the page shows the command with --origin for the address it is served from:
// another site open in the same browser is refused by its Origin), and so must every browser request to /mcp (a page of another site cannot drive it). MCP clients that are not
// browsers send no Origin and are admitted: a program on this machine can use the bridge. Node.js built-ins only. Protocol logs go to stderr; stdout carries MCP messages only.
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { homedir, networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_PORT = 8791;   // the Android lab's bridge uses 8790: both can run on one machine
export const DEFAULT_ORIGINS = ['http://127.0.0.1:8080', 'http://localhost:8080'];   // a local copy of the page (page/serve-local.mjs); kept equal to page/mcp/mcp-link.mjs
export const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
export const SERVER_INFO = { name: 'ios-browser-lab', title: 'iOS Browser Lab (page open in the browser)', version: '1.0.0' };
const MAX_RESULT_BYTES = 24 * 1024 * 1024;
export const MAX_APP_BYTES = 1024 * 1024 * 1024;
const LONG_CALL_MS = 300000;   // reading, loading and starting an app can take minutes for a large one

const obj = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const str = description => ({ type: 'string', description }), num = description => ({ type: 'number', description }), bool = description => ({ type: 'boolean', description });
const target = { ref: str('short ref from ui_tree (e.g. e1)'), text: str('a visible text of the element (the one that is exactly it, else the first that contains it)'), element_key: str('key of a layout_bounds element'), x: num('x in points of the screen'), y: num('y in points of the screen') };
const imgOpts = { max_width: num('maximum width of that image in px (default 1080)'), format: str('image format: "png" (default), "jpeg" or "webp"'), quality: num('compression quality for jpeg/webp (0.1-1.0 or 10-100, default 0.85)') };
const after = { wait_ms: num('wait for the screen to stop changing afterwards, up to (default 1500)'), settle_ms: num('quiet period without new frames before returning, in ms (default 120; 0 returns immediately)'), diff: bool('include incremental uiDiff against the last ui_tree/ui_diff snapshot (default false)'), screenshot: bool('return the screenshot afterwards'), ...imgOpts };
const launchWait = { wait_frame: bool('wait for the app\'s first frame before returning (default false)'), timeout_ms: num('with wait_frame/screenshot: maximum time in ms (default 30000)'), settle_ms: num('quiet period after the first frame before returning/capturing, in ms (default 0)'), screenshot: bool('capture and return the screenshot once the frame is ready (implies wait_frame)'), ...imgOpts };
const follow = { since: num('only what came after this cursor (the "next" of the previous response)'), start: str('"now": returns nothing, only the cursor to follow from now on'), from_time: str('from this moment (ISO 8601 or milliseconds)'), last_seconds: num('only the last N seconds'), wait_ms: num('wait up to N ms for something new (max 30000)') };
/** The tools; the page (page/mcp/mcp-tools.mjs) answers each one by name. Coordinates are points of the device screen (origin top-left), as layout_bounds gives them. */
export const TOOLS = [
  { name: 'lab_status', description: 'What the lab page shows now: the open app (name, bundle id, whether it can run and what was refused), whether it is running or opening, how many frames it has drawn, why a run ended, the engine and mode (strict or tolerant), the device (screen in points, orientation, appearance, locale, iOS version), the screen and the extensions.', inputSchema: obj() },
  { name: 'wait_frame', description: 'Waits for a frame of the running app: its first one (after apps open, install_app or relaunch), or with after one newer than that frame count (the screen changed). Pass settle_ms to wait until rendering settles, and screenshot: true to return the image immediately in the same call.',
    inputSchema: obj({ timeout_ms: num('maximum time (default 15000)'), after: num('wait for a frame count above this one (the "frames" of an earlier answer)'), settle_ms: num('quiet period without new frames before returning, in ms (default 0)'), screenshot: bool('capture and return the screenshot once ready (default false)'), ...imgOpts }) },
  { name: 'wait_ready', description: 'Waits until the current app screen reports ready: true.', inputSchema: obj({ timeout_ms: num('maximum time in ms (default 15000)') }) },
  { name: 'screenshot', description: 'Image (PNG by default, or jpeg/webp) of the app\'s screen as the page draws it, or of one element: by short ref (from ui_tree), visible text, layout_bounds key, or a rectangle (bounds, in points). Fails when no app is running or it has not drawn a frame yet (the home screen is the page\'s own, not an app frame).',
    inputSchema: obj({ ref: target.ref, text: target.text, element_key: target.element_key, bounds: obj({ left: num(''), top: num(''), right: num(''), bottom: num('') }, ['left', 'top', 'right', 'bottom']), ...imgOpts, wait_frame: bool('wait for the app\'s first frame before (default false)'), timeout_ms: num('with wait_frame: maximum time (default 15000)'), settle_ms: num('with wait_frame: quiet period after the first frame before capturing, in ms (default 0)') }) },
  { name: 'layout_bounds', description: 'The elements of the frame on screen (what "Show layout bounds" outlines): each with key, kind (text, image, view), bounds in points, its texts, accessibility labels and identifier (testTag) when the app set them. Read from the frame the app drew; keys change when the screen does.', inputSchema: obj() },
  { name: 'ui_tree', description: 'Compact snapshot of visible UI elements with stable short refs (e1, e2, ...) usable by tap, type, swipe, scroll, screenshot and steps. Resets the baseline for ui_diff.',
    inputSchema: obj({ text: str('filter by visible text substring'), exact_text: str('filter by exact visible text'), test_tag: str('filter by exact accessibility identifier / testTag'), role: str('filter by role, kind or name'), clickable: bool('filter by clickable state'), scrollable: bool('filter by scrollable state'), editable: bool('filter by editable state'), include_bounds: bool('include @left,top-right,bottom coordinates'), limit: num('max elements to return (default 200, max 1000)') }) },
  { name: 'ui_diff', description: 'Incremental +/-/~ diff of the visible UI elements since the last ui_tree, ui_diff, steps or input with diff: true.',
    inputSchema: obj({ include_bounds: bool('include @left,top-right,bottom coordinates in diff lines'), max_lines: num('maximum diff lines to return (default 80, max 500)') }) },
  { name: 'view_tree', description: 'The UIKit view hierarchy of the running app, read from its memory (the Layout tab): each UIWindow with its views (class, frame, text, the view controller it belongs to, handle for inspect), and "rendered", the hierarchy of the frame on screen. An app with the SwiftUI lifecycle has no UIKit views (windows is empty and a note says so); rendered is what it has.', inputSchema: obj({ max_nodes: num('maximum nodes of "rendered" (default 800)') }) },
  { name: 'view_controllers', description: 'The view controllers on screen: the top one and the tree (class, title, hidden, whether it hosts SwiftUI), with handles for inspect.', inputSchema: obj() },
  { name: 'view_models', description: 'The ViewModels and observable stores of the running app (Swift and Objective-C objects the screen holds), with handle and class.', inputSchema: obj() },
  { name: 'inspect', description: 'The fields of an object of the running app as JSON (read-only; nothing is called in the app).', inputSchema: obj({ handle: str('handle'), depth: num('depth (default 2)') }, ['handle']) },
  { name: 'field', description: 'A value by path from an object: "state.items.0.title" (an array of parts for keys with dots).', inputSchema: obj({ handle: str('handle'), path: { type: ['string', 'array'], items: { type: 'string' } }, depth: num('depth (default 1)') }, ['handle', 'path']) },
  { name: 'statics', description: 'The static state of a class the app has loaded (singletons, shared instances, class-level storage), as the extensions\' lab.statics reads it.', inputSchema: obj({ class_name: str('class name') }, ['class_name']) },
  { name: 'static_field', description: 'A value by path from a static field.', inputSchema: obj({ class_name: str('class name'), path: { type: ['string', 'array'], items: { type: 'string' } } }, ['class_name', 'path']) },
  { name: 'methods', description: 'The methods of an object (by handle) or of a class, read from Objective-C and Swift metadata.', inputSchema: obj({ handle: str('handle of an object'), class_name: str('or the name of a class'), match: str('part of the name') }) },
  { name: 'invoke_method', description: 'Invokes a Swift or Objective-C method or property getter/setter on a live object (by handle) or class on the app\'s main thread.',
    inputSchema: obj({ handle: str('live object handle for instance methods'), class_name: str('class name (for static/class methods or when no handle is passed)'), method: str('method name or ObjC selector'), signature: str('optional overload signature disambiguator'), args: { type: 'array', description: 'JSON arguments matching the method parameters' } }, ['method']) },
  { name: 'classes', description: 'Classes of the running app whose name contains the text.', inputSchema: obj({ match: str('part of the name'), limit: num('maximum (default 100)') }, ['match']) },
  { name: 'instances', description: 'The live objects of a class (subclasses included), with handles.', inputSchema: obj({ class_name: str('class name'), limit: num('maximum (default 20)') }, ['class_name']) },
  { name: 'referrers', description: 'Who holds an object: the objects (with the field) that point to it.', inputSchema: obj({ handle: str('handle') }, ['handle']) },
  { name: 'plugins', description: 'The page\'s extensions and the output of each (texts, tables, JSON and images of the blocks), status and errors. outputs: the blocks written with an id (lab.ui.text/kv/table/json(..., { id })) as one JSON object, id -> value.', inputSchema: obj({ id: str('only this extension (id or name)'), include_images: bool('include the images of the blocks (default true)') }) },
  { name: 'get_plugin', description: 'One extension with its code (plugins lists them without it): id, name, on/off, bundle id filter, status, last errors and the code.', inputSchema: obj({ plugin: str('id or name of the extension') }, ['plugin']) },
  { name: 'save_plugin', description: 'Creates an extension of the lab page (leave "plugin" out; pass name and code) or edits one (plugin: id or name). An extension is JavaScript that runs in a Worker of the page with the lab API (lab.on, lab.screen, lab.viewModels, lab.inspect, lab.ui.text/json/table with { id }, lab.button ...; it only reads the app); docs: the Extensions page of the site. To edit, pass code (replaces all of it) or edits (each old_text must appear exactly once; all or nothing), and/or name, enabled, bundle_filter. It is stored in the browser like one written in Controls › Extensions and starts at once when on; the answer has its status and its errors. Use plugins / click_plugin_button to read its output.',
    inputSchema: obj({ plugin: str('id or name of the extension to edit; leave out to create'), name: str('name (required to create)'), code: str('the whole code (required to create)'),
      edits: { type: 'array', description: 'changes to parts of the code of an existing extension, applied in order', items: obj({ old_text: str('text in the current code, found exactly once'), new_text: str('what replaces it') }, ['old_text', 'new_text']) },
      enabled: bool('on (default for a new extension) or off'), bundle_filter: str('bundle ids it runs for, separated by commas, * as a wildcard; empty = every app'), wait_ms: num('wait for the extension to start up to (default 2000)') }) },
  { name: 'click_plugin_button', description: 'Clicks an extension\'s button (lab.button), like the user: the extension\'s code runs and the response comes when it finishes (ok, time, new errors), with outputs (the extension\'s blocks that have an id, as JSON: id -> value) and written (the ids this click wrote). plugins lists each extension\'s buttons.',
    inputSchema: obj({ plugin: str('id or name of the extension'), button: str('id of the button (or its text)'), wait_ms: num('wait for the code to finish up to (default 10000)') }, ['plugin', 'button']) },
  { name: 'console', description: 'The app\'s console as the Console tab holds it: stdout, stderr and os_log lines since the page opened. To follow: pass since = the "next" of the previous response (only new lines) and wait_ms to wait until they arrive.',
    inputSchema: obj({ level: str('lowest level: stdout, debug, info, default, error or fault (stderr counts as error)'), stream: str('only stdout, stderr or oslog'), contains: str('text in the subsystem, the category or the message'), limit: num('maximum lines, the most recent (default 200)'), ...follow }) },
  { name: 'network', description: 'The app\'s network log (the Network tab): method, URL, status, time, whether a mock answered, you blocked it or a Redirect hosts rule sent it elsewhere, and the error the app got; with include_body, the headers and the bodies the log kept (text). To follow: since and wait_ms, as in console.',
    inputSchema: obj({ contains: str('text in the URL or the method'), limit: num('maximum, the most recent (default 50)'), ...follow, include_body: bool('include the headers and the bodies (text, up to 20 KB each)') }) },
  { name: 'execution_log', description: 'The lab\'s execution log (the Execution log tab): what the page and the engine did and what stopped, in order, including what MCP calls changed.', inputSchema: obj({ contains: str('only lines with this text'), limit: num('maximum lines, the most recent (default 200)') }) },
  { name: 'events', description: 'Unified cursor feed of console errors/faults, network failures (4xx/5xx/errors) and significant execution log events. Pass start="now" first or since=<next>.',
    inputSchema: obj({ since: num('only events after this cursor (next from previous call)'), start: str('"now": returns nothing, only the cursor to follow from now on'), types: { type: 'array', items: { type: 'string', enum: ['console', 'network', 'trace'] }, description: 'only these event kinds (default all)' }, limit: num('maximum events (default 100, max 500)'), wait_ms: num('wait up to N ms for a new event (max 30000)') }) },
  { name: 'export_har', description: 'Exports the app\'s recorded network log as a HAR 1.2 document (with bodies and sensitive header redaction enabled by default).',
    inputSchema: obj({ include_bodies: bool('include request/response bodies (default true)'), redact_sensitive: bool('redact Authorization, Cookie, Set-Cookie, x-api-key, x-auth-token (default true)'), contains: str('filter URL or method substring'), limit: num('max entries (default 200, max 2000)') }) },
  { name: 'set_har_replay', description: 'Loads a HAR 1.2 recording (or captures the current Network log) into HAR Replay for offline response replay, updates options, or clears it.',
    inputSchema: obj({ har: { description: 'HAR 1.2 object or JSON string' }, capture: bool('true to capture from the current Network log'), clear: bool('true to clear HAR replay'), name: str('display name'), enabled: bool('enable or disable replay'), unmatched: str('"passthrough" | "fail" | "error"'), looseQuery: bool('ignore query parameters when exact match misses'), ignoreQuery: { description: 'query param names to ignore (comma-separated string or array)' }, matchBody: bool('also match request body'), timing: str('"none" | "recorded"') }) },
  { name: 'har_replay_status', description: 'Live status of HAR Replay: active, name, entry count, hits, and unmatched requests.', inputSchema: obj() },
  { name: 'diagnostics', description: 'The diagnostics summary of the page (Execution log › Summary), as text: the result of the run, what stopped it and where, what is unsupported or was tolerated, the settings in effect.', inputSchema: obj() },
  { name: 'set_mock', description: 'Creates or replaces (same id) an endpoint mock: the app\'s requests that match method and URL get this response without going to the network (or, with mode "json-patch", fetch the upstream response and apply body as an RFC 7386 JSON Merge Patch). It lives in Controls › Network › Endpoint mocks of the open app (an app must be open: mocks are kept per app). Afterwards, use relaunch so the app fetches again.',
    inputSchema: obj({ url: str('URL or pattern (https://api.example.com/v1/profile, *.example.com/v1/*)'), method: str('GET, POST, ... or ANY (default)'), status: num('HTTP status (default 200)'), body: { description: 'response body (or RFC 7386 JSON Merge Patch when mode is "json-patch"): text, or an object (becomes JSON)' }, headers: { type: 'object', description: 'response headers, { "Content-Type": "application/json" }' }, delay_ms: num('response delay'), id: str('id to replace the same mock later'), name: str('name shown in the list'), query: str('"ignore" (default) or "exact"'), mode: str('"replace" (default) or "json-patch" (RFC 7386 merge patch over upstream JSON)'), enabled: bool('on (default) or off') }, ['url']) },
  { name: 'remove_mock', description: 'Removes a mock by id (from set_mock or list_mocks).', inputSchema: obj({ id: str('id of the mock') }, ['id']) },
  { name: 'list_mocks', description: 'The mocks of the open app, with how many times each one answered.', inputSchema: obj() },
  { name: 'set_block', description: 'Creates or replaces (same id) a blocked-call rule: the app\'s calls that match are NOT sent and fail at once with a URLSession error. scope "endpoint" (method + url pattern, as in set_mock) or "host" (a whole host). It lives in Controls › Network › Blocked calls of the open app (shown, counted, in the Network log as stopped by you, the execution log and the summary) and is removable (remove_block). Afterwards, use relaunch so the app calls again. The lab never adds a rule by itself.',
    inputSchema: obj({ scope: str('"endpoint" (default when url is given) or "host"'), url: str('endpoint: URL or pattern (https://api.example.com/v1/profile, /v1/*, *.example.com/v1/*)'), method: str('endpoint: GET, POST, ... or ANY (default)'), query: str('endpoint: "ignore" (default) or "exact"'), host: str('host: api.example.com, *.example.com (one label) or api.example.com:8443; every method, scheme and path'), id: str('id to replace the same rule later'), name: str('name shown in the list'), enabled: bool('on (default) or off') }) },
  { name: 'remove_block', description: 'Removes a blocked-call rule by id (from set_block or list_blocks).', inputSchema: obj({ id: str('id of the rule') }, ['id']) },
  { name: 'list_blocks', description: 'The blocked-call rules of the open app, with how many calls each one stopped.', inputSchema: obj() },
  { name: 'host_redirects', description: 'The Redirect hosts rules (the app asks for one host, the lab sends the request to another, e.g. a local server): without rules, the current ones; rules replaces all of them: [{ from: "api.example.com", to: "localhost:8080", enabled: true }].', inputSchema: obj({ rules: { type: 'array', items: { type: 'object' }, description: 'the new rules (replaces all)' } }) },
  { name: 'export_config', description: 'The export of the Controls, as the page\'s Export button: a JSON document (format ios-lab-config, version 1) with settings (every device and execution setting), permissions (the open app\'s answers), package { name, mocks, blockedCalls } of the open app and plugins (the extensions with their code). parts limits it. Left out on purpose: the app\'s data and files, what extensions produced, and the installed apps.',
    inputSchema: obj({ parts: { type: 'array', items: { type: 'string', enum: ['settings', 'permissions', 'mocks', 'blockedCalls', 'plugins'] }, description: 'only these parts (default: all)' } }) },
  { name: 'import_config', description: 'The import of the Controls, through the page\'s own Import: applies a whole document made by export_config (or a file saved with Export). The device settings in it REPLACE the page\'s; the mocks and blocked calls it carries replace the open app\'s lists; its extensions replace the ones with the same id or are added. A document without settings, of another format or with a malformed part is refused with the reason and nothing changes. A document that carries extensions is JavaScript the page would run: it is refused unless allowPlugins is true.',
    inputSchema: obj({ document: { description: 'the document: the object export_config returned as "document", or its JSON text' }, allowPlugins: bool('true to import a document that carries extensions, after reviewing their code; without it such a document is refused and nothing changes') }, ['document']) },
  { name: 'device', description: 'The device settings (Controls › Device, Network, Execution): without set, the current settings object, the screen it gives and the options; set is a part of that object, merged in and applied right away like the panel, e.g. { "dark": true }, { "orientation": "landscape" }, { "device": "<id from options>" }, { "locale": "pt", "region": "BR" }, { "dynamicType": 5 }, { "battery": 20, "charging": false }, { "network": { "connectivity": "offline" } }, { "renderer": "gpu" | "cpu" }, { "headlessRender": true | false } (renderer and headlessRender apply live). An unknown key or a value the page does not take refuses the whole change. Settings the app reads when it starts (locale, region, time zone, launch arguments, engine options) are listed as applyAtLaunch: relaunch applies them.', inputSchema: obj({ set: { type: 'object', description: 'settings to change (a part of the settings object)' } }) },
  { name: 'tap', description: 'Taps an element (by visible text or layout_bounds key) or a point (x, y in points): a real touch, finger down and up, sent to the engine as the device view sends a click. Then waits for the screen to stop changing and says how many frames the tap produced (framesAfter: 0 means nothing was redrawn).',
    inputSchema: obj({ ...target, hold_ms: num('how long the finger stays down (default 60; 600 or more for a long press)'), ...after }) },
  { name: 'type', description: 'Types into the text field that has the keyboard focus, through the page\'s own text input (it replaces the whole text; the app receives it as typed text). Give a target (text, element_key or x and y) to tap the field first. Fails when the app has no focused text field. submit sends Return on a one-line field.',
    inputSchema: obj({ value: str('the text'), submit: bool('press Return afterwards (default false)'), ...target, ...after }, ['value']) },
  { name: 'swipe', description: 'Drags a finger across the screen: from a point (from_x, from_y) or an element (ref, text, element_key) to a point (to_x, to_y) or by a distance (dx, dy), over duration_ms. Real touch events (down, moves, up): scrolls lists, pages, drags. To scroll down a list, swipe up (negative dy).',
    inputSchema: obj({ from_x: num('x where the finger goes down, in points'), from_y: num('y where the finger goes down'), ref: target.ref, text: target.text, element_key: target.element_key, to_x: num('x where it lifts'), to_y: num('y where it lifts'), dx: num('or how far it moves horizontally, in points'), dy: num('and vertically (negative = up)'), duration_ms: num('how long the drag takes (default 300)'), ...after }) },
  { name: 'scroll', description: 'Scrolls with a mouse wheel over a point (or an element, or the middle of the screen): positive dy scrolls down, positive dx to the right, in points. It is the wheel path of the device view (what scrolling with a mouse over the device does), not a finger: use swipe for a drag.',
    inputSchema: obj({ dy: num('vertical wheel distance in points (default 300)'), dx: num('horizontal'), ...target, ...after }) },
  { name: 'scroll_info', description: 'Reads live scroll containers (UIScrollView and SwiftUI ScrollViewModel) with viewport, content size, and scroll offsets.',
    inputSchema: obj({ handle: str('optional scroll container handle'), all: bool('return all active scroll containers (default false)') }) },
  { name: 'scroll_to', description: 'Scrolls an active scroll container to coordinates (x, y) or percentages (percent_x, percent_y).',
    inputSchema: obj({ handle: str('optional scroll container handle'), x: num('target horizontal offset in pt'), y: num('target vertical offset in pt'), percent_x: num('horizontal scroll percent 0-100'), percent_y: num('vertical scroll percent 0-100'), steps: num('wheel increments (default 8)'), ...after }) },
  { name: 'steps', description: 'Executes up to 50 sequential UI actions (tap, type, swipe, scroll, wait, wait_frame, wait_ready, assert) in one MCP round trip, returning the per-step trace, frame count, incremental uiDiff and optional screenshot.',
    inputSchema: obj({ steps: { type: 'array', items: { type: 'object' }, description: 'list of { action, ...args } objects' }, stop_on_error: bool('stop on the first failed step (default true)'), screenshot: bool('return the final screenshot'), ...imgOpts }, ['steps']) },
  { name: 'record_screen', description: 'Records the virtual iOS device screen as video. action "start" begins recording; "stop" ends it and writes the file at path on the bridge\'s machine (.mp4 or .webm, or a folder / auto-named file); "status" reports recording state; "discard" drops a finished video.',
    inputSchema: obj({ action: str('start | stop | status | discard'), path: str('stop: video file to write on the bridge\'s machine (.mp4 or .webm), or a folder'), fps: num('start: frames per second, 1 to 30 (default 12)'), max_width: num('start: maximum video width in px (default 1080)'), max_seconds: num('start: maximum duration, 1 to 300 s (default 60)'), format: str('start: "mp4" or "webm" (default: mp4 if supported, else webm)') }, ['action']) },
  { name: 'apps', description: 'The apps installed on the lab\'s home screen (kept in this browser). action "list" (default): each with bundle id, name, version, size, and which one is open or running; "open": starts one by bundle id (optionally wait_frame / settle_ms / screenshot in one call); "close": Home, the running app is closed (its data is kept); "remove": uninstalls one (its data container is kept, as simctl uninstall here).',
    inputSchema: obj({ action: str('list | open | close | remove'), id: str('bundle id (open, remove)'), ...launchWait }) },
  { name: 'install_app', description: 'Installs an app from the machine where this bridge runs: an .ipa, or a .zip of the .app, of an unencrypted developer build (a debug build for the iOS Simulator or a device; an App Store binary is encrypted and is refused by name). Pass wait_frame: true and/or screenshot: true (with optional settle_ms) to install, launch, settle and capture in one call.',
    inputSchema: obj({ path: str('the .ipa (or .zip) file on the bridge\'s machine'), open: bool('start it after installing (default true)'), ...launchWait }, ['path']) },
  { name: 'relaunch', description: 'Starts the open app again from zero (a new run with the current settings, as the page\'s Relaunch): what the app fetched or read at launch is fetched and read again. Pass wait_frame / settle_ms / screenshot to wait and capture in the same call.', inputSchema: obj({ ...launchWait }) },
  { name: 'reload', description: 'Reloads the running app ("recreate" relaunches in place; "reopen" closes via Home first).', inputSchema: obj({ mode: str('"recreate" (default) or "reopen"'), ...launchWait }) },
  { name: 'simctl', description: 'Runs a simctl command line against the lab\'s device, by the interpreter of the page\'s Terminal, to reuse the commands of a simulator: xcrun simctl list devices, listapps booted, install booted <app.ipa|app.zip> (a file on the bridge\'s machine), launch booted <bundle-id>, terminate booted <bundle-id>, uninstall booted <bundle-id>, openurl booted <custom-scheme link>, io booted screenshot [file.png] (the image comes back; with a file name it is also written on the bridge\'s machine), ui booted appearance [light|dark], spawn booted log show (the console). It is not simctl: any other command fails with its name and status 127, and never runs as something else. "simctl help" lists everything.',
    inputSchema: obj({ command: str('the command line, e.g. "xcrun simctl launch booted com.example.app" (the leading "xcrun simctl" is optional)') }, ['command']) },
  { name: 'code_search', description: 'Searches loaded Mach-O classes, methods, fields, symbols, and C-strings.', inputSchema: obj({ query: str('text or /regex/'), kind: str('"all" (default), "class", "method", "field", "symbol", or "string"'), include_libraries: bool('include system frameworks (default false)'), limit: num('max results (default 80)') }, ['query']) },
  { name: 'code_decompile', description: 'Generates a Swift/ObjC-annotated disassembly view of a class or method with breakpoint addresses.', inputSchema: obj({ class_name: str('class name'), method: str('optional single method filter'), signature: str('optional overload signature') }, ['class_name']) },
  { name: 'code_disassemble', description: 'Disassembles ARM64 instructions of a method, symbol, or address.', inputSchema: obj({ class_name: str('class name'), method: str('method name'), signature: str('optional overload signature'), symbol: str('Mach-O symbol name'), address: str('or guest instruction address'), max_instructions: num('max instructions (default 128)') }) },
  { name: 'code_class_info', description: 'Returns detailed class metadata, fields, properties, methods, and statics.', inputSchema: obj({ class_name: str('class name'), inherited: str('"direct" (default) or "all"'), limit: num('max methods (default 300)') }, ['class_name']) },
  { name: 'code_files', description: 'Lists files in the open app bundle and any extension edits.', inputSchema: obj({ match: str('substring filter'), limit: num('max files (default 500)') }) },
  { name: 'code_read_file', description: 'Reads a file from the open app bundle (or its active edited overlay).', inputSchema: obj({ path: str('relative bundle file path'), encoding: str('"utf8" (default) or "base64"'), max_bytes: num('max bytes (default 262144)') }, ['path']) },
  { name: 'code_edit_file', description: 'Applies a temporary VFS edit overlay to a non-executable app bundle file (visible until reverted or extension stopped).', inputSchema: obj({ path: str('relative file path'), content: str('new file content'), encoding: str('"utf8" (default) or "base64"') }, ['path', 'content']) },
  { name: 'code_revert_file', description: 'Reverts temporary VFS file edits for one path or all edited paths.', inputSchema: obj({ path: str('optional file path; omit to revert all') }) },
  { name: 'code_edit_method', description: 'Patches a Swift or Objective-C method live (returns, throws, or ARM64 instruction words asm).', inputSchema: obj({ class_name: str('class name'), method: str('method name'), signature: str('optional signature'), returns: { description: 'constant replacement return value' }, throws: { description: 'error message or boolean to throw' }, asm: { description: 'array or hex string of 32-bit ARM64 instruction words' } }, ['class_name', 'method']) },
  { name: 'debug_attach', description: 'Attaches the MCP session to ARM64 debugger pause/resume events.', inputSchema: obj() },
  { name: 'debug_detach', description: 'Detaches the debugger and resumes if paused.', inputSchema: obj() },
  { name: 'debug_set_breakpoint', description: 'Sets a breakpoint by class+method, symbol, or guest address.', inputSchema: obj({ class_name: str('class name'), method: str('method name'), signature: str('optional overload signature'), symbol: str('Mach-O symbol'), address: str('or guest instruction address') }) },
  { name: 'debug_remove_breakpoint', description: 'Removes one or all debugger breakpoints.', inputSchema: obj({ id: str('breakpoint id'), class_name: str('class name'), method: str('method name'), address: str('guest address') }) },
  { name: 'debug_breakpoints', description: 'Lists configured debugger breakpoints.', inputSchema: obj() },
  { name: 'debug_pause', description: 'Pauses the running app in the ARM64 debugger.', inputSchema: obj() },
  { name: 'debug_continue', description: 'Resumes execution from a debugger pause.', inputSchema: obj() },
  { name: 'debug_step', description: 'Steps the paused thread ("into", "over", or "out").', inputSchema: obj({ mode: str('"into" (default), "over", or "out"') }) },
  { name: 'debug_run_to', description: 'Continues until execution reaches a target instruction address.', inputSchema: obj({ address: str('target guest address') }, ['address']) },
  { name: 'debug_threads', description: 'Lists live Mach/pthread threads with their current PC and location.', inputSchema: obj() },
  { name: 'debug_stack', description: 'Returns the backtrace of the paused or active thread.', inputSchema: obj() },
  { name: 'debug_locals', description: 'Inspects ARM64 registers (x0..x30, sp, pc) and self/receiver object on a thread.', inputSchema: obj({ tid: num('optional thread id') }) },
  { name: 'debug_evaluate', description: 'Evaluates a register (x0..x30, fp, lr, sp, pc, d0..d7) or self.<field> expression.', inputSchema: obj({ expr: str('register or self.<field> expression'), tid: num('optional thread id') }, ['expr']) },
  { name: 'debug_set_local', description: 'Modifies a general-purpose or floating register (x0..x28, d0..d7) on a paused thread.', inputSchema: obj({ name: str('register name, e.g. x0 or d0'), value: { description: 'numeric/hex value' }, tid: num('optional thread id') }, ['name', 'value']) },
  { name: 'debug_wait', description: 'Waits for the ARM64 debugger to pause on a breakpoint or step.', inputSchema: obj({ timeout_ms: num('maximum wait time in ms (default 15000)') }) },
];

/** The page side of a path: { action, id } for /events, /result, /hello and /file/<id>; null for anything else. */
export function pageRoute(pathname) {
  const parts = String(pathname ?? '').split('/').slice(1), action = parts[0], rest = parts.slice(1);
  if (!['events', 'result', 'file', 'hello'].includes(action)) return null;
  if (action === 'file') return rest.length === 1 && rest[0] ? { action, id: rest[0] } : null;
  return rest.length === 0 || (rest.length === 1 && rest[0] === '') ? { action, id: null } : null;
}

/** The words of a simctl command line as the page's interpreter splits them (page/simctl.mjs words: quotes, backslashes); null when a quote is left open. */
export function simctlWords(line) {
  const args = [], text = String(line ?? ''); let word = '', quote = '', started = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === quote) { quote = ''; continue; }
    if (c === '\\' && quote !== "'") { if (++i >= text.length) return null; word += text[i]; started = true; continue; }
    if (quote || !/\s/.test(c)) { if (!quote && (c === '"' || c === "'")) quote = c; else word += c; started = true; }
    else if (started) { args.push(word); word = ''; started = false; }
  }
  if (quote) return null;
  if (started) args.push(word);
  return args;
}
/**
 * The local files a simctl call names: `reads` for `install booted <file>`, `writes` for `io booted screenshot <file>`. Nothing else in a command line is ever read or
 * written here. The page's interpreter asks for an install by the path as written, and writes a screenshot to the one output of the call.
 */
export function simctlLocalFiles(command) {
  const words = simctlWords(command) ?? [];
  if (words[0] === 'xcrun' && words[1] === 'simctl') words.splice(0, 2); else if (words[0] === 'simctl') words.shift();
  if (words[0] === 'install' && words[1] === 'booted' && words.length === 3) return { reads: [words[2]], writes: [] };
  if (words[0] === 'io' && words[1] === 'booted' && words[2] === 'screenshot' && words.length === 4 && words[3] !== '-') return { reads: [], writes: [words[3]] };
  return { reads: [], writes: [] };
}

/** The bridge: an HTTP side for the page and an MCP side (handle(message) -> response or null). */
export function createBridge({ port = DEFAULT_PORT, host = '127.0.0.1', origins = DEFAULT_ORIGINS, timeoutMs = 60000, log = message => process.stderr.write(`[lab-mcp] ${message}\n`) } = {}) {
  const allowed = new Set(origins), pending = new Map(), files = new Map(), uploads = new Map(); let page = null, nextId = 1, server = null, refused = null, refusedLogged = 0;
  const cors = (origin, res, extra = {}) => { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); for (const [name, value] of Object.entries(extra)) res.setHeader(name, value); };
  const send = (res, status, body, origin) => { if (origin) cors(origin, res); res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  /** MCP over HTTP (Streamable HTTP, JSON responses only): POST /mcp with one JSON-RPC message or a batch. A browser page of another site is
   *  refused by its Origin; clients that are not browsers send none and are admitted (there is no token). */
  function onMcp(req, res, url, origin) {
    const plain = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }); res.end(body === null ? '' : JSON.stringify(body)); };
    if (origin && !allowed.has(origin)) { plain(403, { error: `origin not allowed: ${origin}` }); return; }
    if (origin) cors(origin, res);
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? 'content-type, authorization, mcp-protocol-version' }); res.end(); return; }
    // never 401: to an MCP client a 401 means "log in with OAuth" (MCP authorization), and clients such as Cursor then start an OAuth flow this bridge does not have
    if (req.method !== 'POST') { plain(405, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Method Not Allowed: this bridge answers POST (no server-initiated stream)' } }, { allow: 'POST' }); return; }
    let size = 0; const chunks = [];
    req.on('data', chunk => { size += chunk.length; if (size > 4 * 1024 * 1024) { req.destroy(); return; } chunks.push(chunk); });
    req.on('end', async () => {
      let message; try { message = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { plain(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return; }
      const one = async item => { try { return await handle(item); } catch (error) { return { jsonrpc: '2.0', id: item?.id ?? null, error: { code: -32603, message: String(error?.message ?? error) } }; } };
      if (Array.isArray(message)) { const answers = (await Promise.all(message.map(one))).filter(Boolean); if (answers.length) plain(200, answers); else plain(202, null); return; }
      const answer = await one(message); if (answer) plain(200, answer); else plain(202, null);   // a notification or a response from the client: accepted, nothing to say
    });
  }
  function onRequest(req, res) {
    const origin = req.headers.origin ?? null, url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/mcp' || url.pathname === '/mcp/') { onMcp(req, res, url, origin); return; }
    // OAuth discovery (RFC 9728 protected-resource and RFC 8414 server metadata, which MCP clients look up): none here, said plainly, so a client goes on without OAuth
    if (url.pathname.startsWith('/.well-known/')) { res.writeHead(404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify({ error: 'this bridge does not use OAuth: connect to http://127.0.0.1:<port>/mcp' })); return; }
    if (!origin || !allowed.has(origin)) {
      if (origin) { refused = { at: Date.now(), origin }; if (Date.now() - refusedLogged > 5000) { refusedLogged = Date.now(); log(`page refused: its origin (${origin}) is not one of the lab's; run with --origin ${origin} to allow it`); } }
      send(res, 403, { error: `origin not allowed: ${origin ?? '(none)'}; run with --origin ${origin ?? '<lab origin>'}` }); return;
    }
    if (req.method === 'OPTIONS') {
      cors(origin, res, { 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? 'content-type', 'Access-Control-Max-Age': '600', ...(req.headers['access-control-request-private-network'] ? { 'Access-Control-Allow-Private-Network': 'true' } : {}) });
      res.writeHead(204); res.end(); return;
    }
    const route = pageRoute(url.pathname), action = route?.action ?? null;
    if (req.method === 'GET' && action === 'events') {
      cors(origin, res); res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      if (page) { page.res.write('event: replaced\ndata: {}\n\n'); page.res.end(); }
      const current = { res, origin, since: Date.now() }; page = current;
      res.write(`event: hello\ndata: ${JSON.stringify({ server: SERVER_INFO, tools: TOOLS.map(tool => tool.name) })}\n\n`);
      const keepAlive = setInterval(() => res.write(': ping\n\n'), 15000);
      req.on('close', () => { clearInterval(keepAlive); if (page === current) { page = null; log('page disconnected'); } });
      log(`page connected (${origin})`); return;
    }
    if (req.method === 'POST' && action === 'result') {
      let size = 0; const chunks = [];
      req.on('data', chunk => { size += chunk.length; if (size > MAX_RESULT_BYTES) { req.destroy(); return; } chunks.push(chunk); });
      req.on('end', () => {
        let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { send(res, 400, { error: 'invalid JSON' }, origin); return; }
        const waiter = pending.get(body?.id); if (!waiter) { send(res, 404, { error: 'unknown or already expired call' }, origin); return; }
        pending.delete(body.id); clearTimeout(waiter.timer); waiter.resolve(body); send(res, 200, { ok: true }, origin);
      });
      return;
    }
    if (req.method === 'GET' && action === 'file') {   // a local file of a call in flight (install_app, simctl install), streamed from disk to the page (nothing is kept here)
      const entry = files.get(route.id ?? ''); if (!entry) { send(res, 404, { error: 'unknown file: its call has already finished' }, origin); return; }
      cors(origin, res); res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(entry.size), 'cache-control': 'no-store' });
      const stream = createReadStream(entry.file, { start: 0, end: entry.size - 1 }); stream.on('error', () => res.destroy()); res.on('close', () => stream.destroy()); stream.pipe(res); return;
    }
    if (req.method === 'POST' && action === 'file') {   // the bytes of a file a call in flight writes on this machine (simctl io booted screenshot <file>), streamed to disk
      const slot = uploads.get(route.id ?? ''); if (!slot) { send(res, 404, { error: 'unknown output file: its call has already finished' }, origin); return; }
      if (slot.exts && !slot.named) { const ext = url.searchParams.get('ext') ?? ''; if (!slot.exts.includes(ext)) { send(res, 400, { error: `extension not accepted for this file (${slot.exts.join(', ')})` }, origin); return; } slot.dest += `.${ext}`; slot.named = true; }   // a file the bridge named without its extension: the page says which of the allowed ones it is
      const out = createWriteStream(slot.dest, { flags: slot.append ? 'a' : 'w' }); let bytes = 0, failed = false;
      const fail = (status, message) => { if (failed) return; failed = true; out.destroy(); slot.error = message; send(res, status, { error: message }, origin); };
      out.on('error', error => fail(500, `could not write ${slot.dest}: ${error.code ?? error.message}`));
      req.on('data', chunk => { bytes += chunk.length; if (bytes > MAX_APP_BYTES) { fail(413, 'file larger than 1 GiB'); req.destroy(); return; } if (!failed) out.write(chunk); });
      req.on('end', () => { if (failed) return; out.end(() => { if (failed) return; slot.bytes = (slot.bytes ?? 0) + bytes; slot.written = true; send(res, 200, { ok: true, bytes }, origin); }); });
      return;
    }
    if (req.method === 'GET' && action === 'hello') { send(res, 200, { server: SERVER_INFO, connected: !!page }, origin); return; }
    send(res, 404, { error: 'not found' }, origin);
  }
  /** Sends one tool call to the page; resolves with { content, isError }. */
  function callPage(name, args) {
    if (!page) {
      const mismatch = refused && Date.now() - refused.at < 10 * 60 * 1000 ? ` A page of ${refused.origin} tried to connect ${Math.round((Date.now() - refused.at) / 1000)} s ago and was refused by its origin: start the bridge with --origin ${refused.origin} (the command in Controls › Extensions › MCP carries it).` : '';
      return Promise.resolve({ isError: true, content: [{ type: 'text', text: `The iOS Browser Lab page is not connected. Open the lab in the browser: it connects to the bridge by itself (Controls › Extensions › MCP shows the state).${mismatch}` }] });
    }
    const long = ['install_app', 'simctl', 'apps', 'relaunch', 'steps'].includes(name), waits = name === 'wait_frame' || (name === 'screenshot' && args?.wait_frame);   // opening an app can take minutes; a wait is as long as the caller asked
    const asked = (value, fallback) => (Number.isFinite(Number(value)) ? Math.max(0, Math.min(300000, Number(value))) : fallback);
    const id = nextId++, wait = waits ? Math.max(timeoutMs, asked(args?.timeout_ms, 15000) + 5000) : long ? Math.max(timeoutMs, LONG_CALL_MS) : Math.max(timeoutMs, asked(args?.wait_ms, 0) + 30000);
    return new Promise(resolve => {
      const timer = setTimeout(() => { pending.delete(id); resolve({ isError: true, content: [{ type: 'text', text: `The page did not answer in ${Math.round(wait / 1000)} s (tab in the background or busy?).` }] }); }, wait);
      pending.set(id, { resolve: body => resolve(body.ok === false ? { isError: true, content: [{ type: 'text', text: String(body.error ?? 'page failure') }] } : { content: Array.isArray(body.content) ? body.content : [{ type: 'text', text: JSON.stringify(body.content ?? null) }], isError: !!body.isError }), timer });
      page.res.write(`event: call\ndata: ${JSON.stringify({ id, tool: name, args: args ?? {} })}\n\n`);
    });
  }
  const absolute = given => path.resolve(given === '~' || given.startsWith('~/') ? path.join(homedir(), given.slice(1)) : given);
  /** A file of this machine offered to the page for the length of a call: { entry: { id, name, size } } or { missing: reason }. */
  async function offer(given, ids) {
    const file = absolute(given); let info;
    try { info = await stat(file); } catch (error) { return { missing: error?.code === 'ENOENT' ? 'No such file or directory (on the machine where the lab-mcp bridge runs)' : String(error?.code ?? error?.message ?? error) }; }
    if (info.isDirectory()) return { missing: 'is a folder: a .app folder cannot be sent to the page by the bridge (use the .ipa, or a .zip of the .app)' };
    if (!info.isFile()) return { missing: 'not a file' };
    if (info.size > MAX_APP_BYTES) return { missing: 'larger than 1 GiB' };
    const id = randomBytes(16).toString('hex'); files.set(id, { file, size: info.size }); ids.push(id);
    return { entry: { id, name: path.basename(file), size: info.size } };
  }
  /** install_app: the file at `path` is offered to the page for the length of the call. */
  async function installCall(args) {
    if (!page) return callPage('install_app', {});   // says that the page is not connected
    if (typeof args?.path !== 'string' || !args.path.trim()) return { isError: true, content: [{ type: 'text', text: 'path is required: the .ipa (or .zip of the .app) on the machine where the bridge runs.' }] };
    const ids = [], offered = await offer(args.path.trim(), ids);
    try { return await callPage('install_app', { ...args, path: args.path.trim(), ...(args.open === false ? { open: false } : {}), bridge: offered.entry ? { file: offered.entry } : { missing: offered.missing } }); }
    finally { for (const id of ids) files.delete(id); }
  }
  /** simctl: the local file the command line names is offered to the page (install) or opened for it to write (io booted screenshot <file>) for the length of the call. */
  async function simctlCall(args) {
    if (!page) return callPage('simctl', {});   // says that the page is not connected
    const command = typeof args?.command === 'string' ? args.command : '', named = simctlLocalFiles(command), local = { files: {}, missing: {}, outputs: {} }, ids = [], slots = [];
    for (const given of named.reads) { const offered = await offer(given, ids); if (offered.entry) local.files[given] = offered.entry; else local.missing[given] = offered.missing; }
    for (const given of named.writes) {
      const dest = absolute(given);
      try { if ((await stat(dest)).isDirectory()) { local.missing[given] = 'is a folder'; continue; } } catch { /* a new file */ }
      try { if (!(await stat(path.dirname(dest))).isDirectory()) throw new Error('not a directory'); } catch { local.missing[given] = `the folder ${path.dirname(dest)} does not exist on the machine where the lab-mcp bridge runs`; continue; }
      const id = randomBytes(16).toString('hex'), slot = { dest, append: false }; uploads.set(id, slot); slots.push(slot); ids.push(id); local.outputs[given] = { id };
    }
    try {
      const result = await callPage('simctl', { command, bridge: local });
      const written = slots.filter(slot => slot.written).map(slot => `file written on this machine: ${slot.dest} (${slot.bytes} bytes)`);
      return written.length ? { ...result, content: [...result.content, { type: 'text', text: written.join('\n') }] } : result;
    } finally { for (const id of ids) { files.delete(id); uploads.delete(id); } }
  }
  /** record_screen stop: opens an upload slot for the page to stream the recorded video to disk on the bridge's machine. */
  async function recordCall(args) {
    if (args?.action !== 'stop' || !page) return callPage('record_screen', args ?? {});
    const bridge = { outputs: {}, missing: {} }, two = (value) => String(value).padStart(2, '0'), date = new Date(), stamp = `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`, auto = `screen-recording-${stamp}`, formats = ['mp4', 'webm'];
    const given = typeof args.path === 'string' && args.path.trim() ? args.path.trim() : null;
    let dest = absolute(given === null ? auto : given), exts = given === null ? formats : null;
    try { if (given !== null && (await stat(dest)).isDirectory()) { dest = path.join(dest, auto); exts = formats; } } catch { /* a new file */ }
    const ext = exts ? null : path.extname(dest).slice(1).toLowerCase(); let id = null, slot = null;
    if (!exts && !formats.includes(ext)) bridge.missing.recording = `path must end in .mp4 or .webm (or be a folder): ${given}`;
    else { try { if (!(await stat(path.dirname(dest))).isDirectory()) throw new Error('not a directory'); id = randomBytes(16).toString('hex'); slot = { dest, append: false, exts }; uploads.set(id, slot); bridge.outputs.recording = { id, ext }; } catch { bridge.missing.recording = `the folder ${path.dirname(dest)} does not exist on the machine where the lab-mcp bridge runs`; } }
    try {
      const result = await callPage('record_screen', { ...args, bridge });
      return slot?.written ? { ...result, content: [...result.content, { type: 'text', text: `file written on this machine: ${slot.dest} (${slot.bytes} bytes)` }] } : result;
    } finally { if (id) uploads.delete(id); }
  }
  /** One MCP JSON-RPC message -> the response (or null for a notification). */
  async function handle(message) {
    const { id, method, params } = message ?? {}, reply = result => ({ jsonrpc: '2.0', id, result }), fail = (code, text) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message: text } });
    if (message?.jsonrpc !== '2.0' || typeof method !== 'string') return id === undefined ? null : fail(-32600, 'Invalid Request');
    if (id === undefined || id === null) return null;   // notifications (initialized, cancelled ...)
    switch (method) {
      case 'initialize': return reply({ protocolVersion: PROTOCOL_VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOL_VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO,
        instructions: 'Tools of the iOS Browser Lab page open in the browser (an iOS app, an unencrypted developer build, running in the browser). Start with lab_status. Install an .ipa with install_app (or simctl install booted <file>), or start an installed app with apps (action open); then wait_frame. screenshot returns an image; layout_bounds gives the elements on screen with their texts, bounds in points and keys; tap, swipe, scroll and type send real input and say how many frames it produced. view_tree, view_controllers, view_models, inspect and field read the running app without calling it. console, network, execution_log and diagnostics say what the app and the lab did. set_mock, set_block, host_redirects and device change the Controls as the user would; relaunch starts the app again. A tool that needs a running app fails with [no-app] and says how to open one.' });
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools: TOOLS });
      case 'tools/call': {
        const name = params?.name; if (!TOOLS.some(tool => tool.name === name)) return fail(-32602, `unknown tool: ${name}`);
        return reply(name === 'install_app' ? await installCall(params?.arguments ?? {}) : name === 'simctl' ? await simctlCall(params?.arguments ?? {}) : name === 'record_screen' ? await recordCall(params?.arguments ?? {}) : await callPage(name, params?.arguments ?? {}));
      }
      default: return fail(-32601, `Method not found: ${method}`);
    }
  }
  return {
    handle, callPage, get connected() { return !!page; },
    listen: () => new Promise((resolve, reject) => { server = http.createServer(onRequest); server.once('error', reject); server.listen(port, host, () => { log(`listening for the page at http://127.0.0.1:${server.address().port} (origins: ${[...allowed].join(', ')})`); resolve(server.address().port); }); }),
    close: () => new Promise(resolve => { for (const waiter of pending.values()) clearTimeout(waiter.timer); pending.clear(); page?.res.end(); if (server) server.close(() => resolve()); else resolve(); }),
  };
}

/** The addresses an MCP client can use for a bridge bound to `host`: the loopback one, and for 0.0.0.0 every local IPv4 of this machine. */
export function mcpAddresses(host, port, interfaces = networkInterfaces()) {
  const hosts = host === '0.0.0.0' ? ['127.0.0.1', ...Object.values(interfaces).flat().filter(entry => entry && entry.family === 'IPv4' && !entry.internal).map(entry => entry.address)] : [host];
  return [...new Set(hosts)].map(name => `http://${name}:${port}/mcp`);
}

/** MCP over stdio: one JSON-RPC message per line on stdin, responses on stdout. */
export function serveStdio(bridge, { input = process.stdin, output = process.stdout } = {}) {
  let buffer = '';
  input.setEncoding('utf8');
  input.on('data', chunk => {
    buffer += chunk; let at;
    while ((at = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, at).trim(); buffer = buffer.slice(at + 1); if (!line) continue;
      let message; try { message = JSON.parse(line); } catch { output.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n'); continue; }
      const batch = Array.isArray(message) ? message : [message];
      for (const item of batch) bridge.handle(item).then(response => { if (response) output.write(JSON.stringify(response) + '\n'); }, error => output.write(JSON.stringify({ jsonrpc: '2.0', id: item?.id ?? null, error: { code: -32603, message: String(error?.message ?? error) } }) + '\n'));
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2), options = { port: DEFAULT_PORT, host: '127.0.0.1', serve: false, origins: [...DEFAULT_ORIGINS], timeoutMs: 60000 };
  const usage = `node lab-mcp.mjs [serve] [--host 127.0.0.1] [--port ${DEFAULT_PORT}] [--origin <lab origin>]... [--timeout-ms 60000]`;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === 'serve') options.serve = true;
    else if (arg === '--host') options.host = String(args[++i]);
    else if (arg === '--port') options.port = Number(args[++i]);
    else if (arg === '--origin') options.origins.push(String(args[++i]).replace(/\/$/, ''));
    else if (arg === '--timeout-ms') options.timeoutMs = Number(args[++i]);
    else if (arg === '--help' || arg === '-h') { console.error(usage); process.exit(0); }
    else { console.error(`lab-mcp: unknown argument ${arg}\n${usage}`); process.exit(2); }
  }
  const bridge = createBridge(options);
  if (options.host !== '127.0.0.1' && options.host !== 'localhost') process.stderr.write(`[lab-mcp] listening on ${options.host}: ANY machine that reaches this port can drive the lab (there is no token) and the traffic is plain HTTP; use it on networks you trust\n`);
  bridge.listen().then(port => {
    if (!options.serve) { serveStdio(bridge); return; }
    for (const address of mcpAddresses(options.host, port)) process.stderr.write(`[lab-mcp] MCP: ${address}\n`);
    process.stderr.write(`[lab-mcp] in the agent: claude mcp add --transport http ios-lab http://127.0.0.1:${port}/mcp   ·   the lab page connects by itself (Controls › Extensions › MCP shows it)   ·   Ctrl+C stops\n`);
  }, error => { process.stderr.write(`[lab-mcp] could not open port ${options.port}: ${error.message}\n`); process.exit(1); });
  if (!options.serve) process.stdin.on('end', () => bridge.close().then(() => process.exit(0)));
  else for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => bridge.close().then(() => process.exit(0)));
}
