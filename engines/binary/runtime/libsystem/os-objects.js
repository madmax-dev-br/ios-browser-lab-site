// OS objects (os_log_t, dispatch objects) are Objective-C objects on Darwin: classes OS_object (an NSObject subclass), OS_os_log, OS_dispatch_object,
// OS_dispatch_queue, ... (the hierarchy measured on macOS's libdispatch) and Swift and Objective-C code retains and releases them through objc_retain / swift_unknownObjectRetain. The lab's libSystem makes
// those classes in the process's real libobjc once it is initialized (objc_allocateClassPair / objc_registerClassPair), with immortal retain/release methods
// (the objects the lab hands out are never freed: libdispatch's and libtrace's own objects are refcounted, the lab's are process-lifetime), and gives every
// such object a raw isa pointing at its class. Objects made before libobjc is ready get their isa when it is. Without libobjc in the process the objects keep
// isa 0, and a retain through objc then fails as it would on a device without the runtime.
export function addOsObjects(lib, data, ctx) {
  const pending = [];   // [address, className]
  const classes = new Map();
  ctx.osObject = (p, address, className) => { const cls = classes.get(className); if (cls) p.memory.writePtr(address, cls); else pending.push([address, className]); return address; };
  const HIERARCHY = { OS_object: 'NSObject', OS_os_log: 'OS_object', OS_dispatch_object: 'OS_object', OS_dispatch_queue: 'OS_dispatch_object', OS_dispatch_queue_serial_executor: 'OS_dispatch_queue', OS_dispatch_queue_serial: 'OS_dispatch_queue_serial_executor', OS_dispatch_queue_concurrent: 'OS_dispatch_queue', OS_dispatch_queue_main: 'OS_dispatch_queue_serial', OS_dispatch_queue_global: 'OS_dispatch_queue', OS_dispatch_source: 'OS_dispatch_object', OS_dispatch_group: 'OS_dispatch_object', OS_dispatch_semaphore: 'OS_dispatch_object' };
  (ctx.objcReady ??= []).push(p => {
    const dy = p.dyld, objc = dy.images.find(i => i.installName === '/usr/lib/libobjc.A.dylib'); if (!objc) return;
    const fn = name => { const a = dy.lookupIn(objc, name); if (a === null) throw new Error(`libobjc does not export ${name}`); return a; };
    const call = (name, args) => Number(p.call(fn(name), args));
    const str = s => p.allocString(s);
    const imp = (name, body) => p.hostEntry(`OS_object.${name}`, body);
    const immortal = [['retain', '@16@0:8', (pp, c) => c.x[0]], ['release', 'v16@0:8', () => {}], ['autorelease', '@16@0:8', (pp, c) => c.x[0]], ['retainCount', 'Q16@0:8', () => 0xffffffffffffffffn],
      ['_tryRetain', 'B16@0:8', () => 1], ['_isDeallocating', 'B16@0:8', () => 0], ['allowsWeakReference', 'B16@0:8', () => 1], ['retainWeakReference', 'B16@0:8', () => 1]];
    const make = name => {
      if (classes.has(name)) return classes.get(name);
      let cls = call('_objc_lookUpClass', [str(name)]);
      if (!cls) {
        const sup = HIERARCHY[name] === 'NSObject' ? call('_objc_lookUpClass', [str('NSObject')]) : make(HIERARCHY[name]);
        cls = call('_objc_allocateClassPair', [sup, str(name), 0]);
        if (name === 'OS_object') for (const [sel, types, body] of immortal) call('_class_addMethod', [cls, call('_sel_registerName', [str(sel)]), imp(sel, body), str(types)]);
        call('_objc_registerClassPair', [cls]);
      }
      classes.set(name, cls); return cls;
    };
    for (const name of Object.keys(HIERARCHY)) make(name);
    for (const [address, className] of pending.splice(0)) p.memory.writePtr(address, classes.get(className));
  });
}
