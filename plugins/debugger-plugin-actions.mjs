// Plugin-scoped action wrapper for debugger RPCs & owner cleanup.
export function createDebuggerPluginActions(controller) {
  return {
    attach: () => controller.attach(),
    detach: () => controller.detach(),
    setBreakpoint: (owner, spec) => controller.setBreakpoint({ ...spec, owner }),
    removeBreakpoint: (owner, args) => controller.removeBreakpoint({ ...args, owner }),
    breakpoints: () => controller.breakpoints(),
    pause: () => controller.pause(),
    continue: () => controller.continue(),
    stepInto: () => controller.step('into'),
    stepOver: () => controller.step('over'),
    stepOut: () => controller.step('out'),
    runTo: (address) => controller.runTo(address),
    threads: () => controller.threads(),
    stack: (args) => controller.stack(args),
    locals: (args) => controller.locals(args),
    evaluate: (args) => controller.evaluate(args),
    setLocal: (args) => controller.setLocal(args),
    clearOwner: (owner) => controller.clearOwner(owner),
  };
}
