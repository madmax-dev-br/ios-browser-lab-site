// The registry of the lab libSystem's answers that are not the device's in every case. Each entry is one of three kinds, and no other:
//   'exact'      the answer is what the device does, for every argument the lab accepts (listed when it was once in doubt);
//   'refused'    arguments whose semantics the lab cannot provide fail at the call, by name: an error return the program sees, and the call named in the run
//                report's "refused by name" list (p.refused);
//   'tolerated'  the call succeeds with an answer that differs from the device's only in a way the entry's `why` says cannot change what a correct program
//                does; it is named in the run report's "tolerant stubs that ran" list (p.tolerated) the first time it runs.
// TOLERANT-ANSWERS.md is generated from this list (tools/gen-tolerant-answers.mjs).
export const ANSWERS = [
  // ---- virtual memory
  { id: 'vm_remap copy', call: 'vm_remap / mach_vm_remap (copy = TRUE)', kind: 'exact', answer: 'a copy of the source pages at the target (fixed, overwrite or anywhere), with the source protection reported', why: 'a copy is what copy = TRUE asks for' },
  { id: 'vm_remap share writable', call: 'vm_remap / mach_vm_remap (copy = FALSE) of memory that is writable in either mapping', kind: 'refused', answer: 'KERN_INVALID_ARGUMENT', why: 'the two ranges must share their pages, so a write through one is seen through the other; the lab has one flat memory and cannot alias two ranges' },
  { id: 'vm_remap share read-only', call: 'vm_remap / mach_vm_remap (copy = FALSE) of read-only or executable memory', kind: 'tolerated', answer: 'a copy, and both ranges are tracked as aliases: a later write to either stops the run by name', why: 'pages that are never written read the same through a copy as through a shared mapping; the first write that would show the difference is refused instead of diverging' },
  { id: 'mprotect', call: 'mprotect / vm_protect / mach_vm_protect', kind: 'tolerated', answer: 'the protection is recorded on the range, not enforced (a read or write through a page made PROT_NONE or read-only does not fault)', why: 'only a program that relies on the fault (a guard page, a write barrier caught with a signal handler) behaves differently, and on a device that program would be stopped by the fault; writes to alias-tracked ranges (vm_remap above) do fault by name' },
  { id: 'munmap', call: 'munmap / vm_deallocate / mach_vm_deallocate', kind: 'tolerated', answer: 'decoded and translated code of the range is dropped; the pages keep their bytes and a later access does not fault; the address range is never handed out again', why: 'only an access after the unmap (a use-after-free, which faults on a device) sees the difference; no other mapping can appear there' },
  { id: 'madvise', call: 'madvise / posix_madvise', kind: 'exact', answer: 'MADV_ZERO zero-fills; every other advice keeps the contents (MADV_FREE and MADV_FREE_REUSABLE allow the kernel to discard them, and keeping them is one of the outcomes they allow)', why: '' },
  { id: 'mlock', call: 'mlock / munlock', kind: 'exact', answer: 'success', why: 'the memory is never paged out' },
  { id: 'mmap shared writable file', call: 'mmap(MAP_SHARED) of a file the app can write (its data container, /tmp)', kind: 'refused', answer: 'MAP_FAILED, errno ENOTSUP', why: 'writes through the mapping would have to reach the file, and writes to the file the mapping; the lab maps a copy' },
  { id: 'mmap shared read-only file', call: 'mmap(MAP_SHARED) of a read-only file (the app bundle, the system image)', kind: 'exact', answer: 'the file bytes; the file cannot change', why: '' },
  { id: 'mmap private file', call: 'mmap(MAP_PRIVATE) of a file', kind: 'exact', answer: 'a private copy of the file bytes', why: 'POSIX leaves unspecified whether later changes to the file show through a private mapping' },
  { id: 'mach_vm_map object', call: 'mach_vm_map / vm_map of a memory object', kind: 'refused', answer: 'stops the run by name', why: 'memory objects (shared memory between mappings or processes) need aliasing' },
  { id: 'vm_copy', call: 'vm_copy, vm_read, vm_write', kind: 'refused', answer: 'not provided: the call stops the run as an unresolved symbol, by name', why: '' },
  { id: 'shm_open', call: 'shm_open, shm_unlink', kind: 'refused', answer: 'not provided: unresolved symbol, by name', why: 'shared memory objects need aliasing' },
  // ---- processes
  { id: 'fork', call: 'fork, vfork, posix_spawn, execve', kind: 'refused', answer: 'not provided: unresolved symbol, by name (an iOS app cannot create processes either)', why: '' },
  { id: 'pthread_atfork', call: 'pthread_atfork', kind: 'exact', answer: 'the handlers are recorded; they never run because the process never forks', why: '' },
  // ---- threads and mach
  { id: 'restartable ranges', call: 'task_restartable_ranges_register / _synchronize', kind: 'exact', answer: 'synchronize moves every other thread whose pc is inside a registered range to its recovery address, as the kernel does before that thread runs again', why: '' },
  { id: 'mach_msg dispositions', call: 'mach_msg (simple messages)', kind: 'exact', answer: 'the received header carries the converted dispositions (MAKE_SEND and COPY_SEND arrive as PORT_SEND, MAKE_SEND_ONCE as PORT_SEND_ONCE), remote and local swapped; complex messages (port or out-of-line descriptors) stop the run by name', why: '' },
  { id: 'port notifications', call: 'mach_port_request_notification', kind: 'refused', answer: 'the request is recorded; when the port it watches is destroyed, the notification the lab does not send stops the run by name', why: 'dead-name, no-senders and port-destroyed notifications are messages the lab does not generate' },
  { id: 'mach_port_construct flags', call: 'mach_port_construct with flags beyond the context, queue limit and insert-send-right ones', kind: 'tolerated', answer: 'the other flags are ignored and named in the report', why: 'the remaining flags (guards, importance, temporary ownership) only change diagnostics and scheduling' },
  { id: 'dispatch lifetimes', call: 'dispatch_retain / dispatch_release / os_retain / os_release', kind: 'tolerated', answer: 'objects are never freed', why: 'a released dispatch object that is still armed or queued stays alive on a device too; a never-freed object differs only in memory use. Finalizers (dispatch_set_finalizer_f) are not provided and stop the run by name' },
  { id: 'thread scheduling', call: 'pthread_attr_setscope / setschedparam / setschedpolicy / setinheritsched / set_qos_class_np, pthread_set_qos_class_self_np', kind: 'tolerated', answer: 'accepted, not applied', why: 'scheduling attributes change only when a thread runs, never what it computes; the stack size, guard size and detach state are applied' },
  { id: 'stack guard', call: 'a thread running past the bottom of its stack', kind: 'tolerated', answer: 'not caught at the guard page: the write lands in the memory below the stack', why: 'on a device the guard page stops that program with a fault; only a program that overflows its stack is affected' },
  // ---- stdio
  { id: 'stdio buffering', call: 'setvbuf / setbuf / setlinebuf', kind: 'tolerated', answer: 'accepted; the streams stay unbuffered (each write reaches the descriptor at once)', why: 'the bytes written are the same; only when they reach the descriptor differs' },
  { id: 'stream locks', call: 'flockfile / funlockfile / ftrylockfile', kind: 'tolerated', answer: 'no lock is taken', why: 'each stdio call is already atomic; only the interleaving of one thread\'s grouped calls with another thread\'s output can differ' },
  // ---- diagnostics and clocks
  { id: 'backtrace', call: 'backtrace', kind: 'exact', answer: 'the return addresses of the frame-pointer chain from the caller, as Darwin\'s thread_stack_pcs walks it', why: '' },
  { id: 'cpu clock', call: 'clock_gettime(CLOCK_PROCESS_CPUTIME_ID / CLOCK_THREAD_CPUTIME_ID)', kind: 'tolerated', answer: 'the monotonic clock', why: 'CPU time only measures; it never orders events' },
  { id: 'getrusage', call: 'getrusage', kind: 'tolerated', answer: 'zeros', why: 'resource usage only measures' },
  { id: 'setrlimit', call: 'setrlimit', kind: 'tolerated', answer: 'success; the limits are not applied', why: 'the lab has no limits to lower; a program that relies on hitting one would be stopped by it on a device' },
  { id: 'uuid_generate_time', call: 'uuid_generate_time', kind: 'tolerated', answer: 'a random (version 4) UUID', why: 'callers use it for uniqueness, which a random UUID gives' },
  { id: 'malloc_destroy_zone', call: 'malloc_destroy_zone', kind: 'tolerated', answer: "the zone's blocks are not freed", why: 'only memory use differs' },
  // ---- missing imports (macho/dyld.js bindValue, deferMissingSuperclasses; macho/process.js dispatchHost)
  { id: 'missing function', call: 'a call to a function nobody provides (missing library, or a symbol a present library lacks)', kind: 'missing', answer: 'strict: the run stops at the call, naming the symbol, its library and the caller. tolerant: X0, X1 and D0-D3 are zero (0, nil, false, 0.0) and the call returns; the symbol is listed under "tolerant stubs that ran" with its library, count and first caller', why: 'a device refuses to launch such a program; lazily the lab runs everything up to the first use, and the tolerant answer is always the neutral zero, never a value chosen to pass a check' },
  { id: 'missing data', call: 'a read or write of a data symbol nobody provides', kind: 'missing', answer: 'both modes: the access faults, naming the symbol and its library', why: 'there is no neutral value for an arbitrary object' },
  { id: 'missing class', call: 'an Objective-C class nobody provides (_OBJC_CLASS_$_ / _OBJC_METACLASS_$_ imports)', kind: 'missing', answer: 'strict: the first message (or other use) faults naming the class and its library. tolerant: the class is nil, as a weak-linked class of an absent library is on a device: messages to it answer nil; listed under "missing classes bound nil"', why: '' },
  { id: 'missing superclass', call: 'a class (or category) of the app whose superclass (or extended class) is a missing class', kind: 'missing', answer: 'both modes: the superclass (the category\'s class) becomes nil so objc ignores the class, as it does when a weak-linked superclass is absent; the load goes on. strict: the class\'s references (__objc_classrefs, __objc_superrefs) name it and its missing superclass at the first message. tolerant: objc makes them nil', why: 'objc reads every superclass when it maps an image, so a guarded superclass would stop the run at load for a class that may never be used' },
  { id: 'overlay install name', call: 'an old Swift overlay install name /usr/lib/swift/libswiftM.dylib that the image does not have', kind: 'missing', answer: 'served by M.framework when the image has it (the lab builds module M\'s Swift symbols there); a symbol it does not export stays unresolved by name; otherwise a missing library', why: 'current iOS keeps those overlays\' symbols in their frameworks' },
  // ---- files
  { id: 'xattr container', call: 'getxattr / setxattr / listxattr / removexattr and their f- forms on files of the data container and /tmp', kind: 'exact', answer: 'kept on the file (shared by its hard links) and saved with the container; XATTR_CREATE gives EEXIST, XATTR_REPLACE and a missing name ENOATTR, a short buffer ERANGE, XATTR_NOFOLLOW acts on the link itself', why: 'APFS on iOS keeps extended attributes on files of the app containers (checked against macOS APFS, tests/src/at-calls.c); macOS adds com.apple.provenance to new files, which iOS does not' },
  { id: 'xattr read-only', call: 'getxattr / listxattr on files of the app bundle and the system image', kind: 'tolerated', answer: 'no attributes (ENOATTR, an empty list); setxattr and removexattr there give EPERM', why: 'those files are written by the installer and the OS, never by the app; the lab does not know which attributes the installer leaves on them, so a program that reads one it did not set could see a difference' },
];
const byId = new Map(ANSWERS.map(a => [a.id, a]));

/** A tolerated answer ran: named once in the run report. */
export function tolerate(p, id, detail = '') {
  const a = byId.get(id); if (!a || a.kind !== 'tolerated') throw new Error(`libsystem/tolerant.js: ${id} is not a tolerated answer`);
  const text = `${a.call}: ${a.answer}${detail ? ` (${detail})` : ''}`; if (!p.tolerated.includes(text)) p.tolerated.push(text);
}
/** A call was refused by name: recorded in the run report; the caller returns its error. */
export function refuse(p, id, detail = '') {
  const a = byId.get(id); if (!a || a.kind !== 'refused') throw new Error(`libsystem/tolerant.js: ${id} is not a refused answer`);
  const text = `${a.call}${detail ? `: ${detail}` : ''} (${a.why})`; (p.refused ??= []); if (!p.refused.includes(text)) p.refused.push(text);
}
