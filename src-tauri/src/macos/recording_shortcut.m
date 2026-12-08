#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <IOKit/hidsystem/IOHIDLib.h>

// Managed on AppKit's main thread. The monitors only act on the configured key.
static id RecordingKeyMonitor;
static CFMachPortRef RecordingEventTap;
static CFRunLoopSourceRef RecordingEventSource;
static uint16_t RecordingKeyCode;
static BOOL RecordingKeyShifted;
static void (*RecordingShortcutPressed)(void);

static CGEventRef ObserveRecordingKey(__unused CGEventTapProxy proxy, CGEventType type,
                                     CGEventRef event, __unused void *context) {
    if (type == kCGEventTapDisabledByTimeout || type == kCGEventTapDisabledByUserInput) {
        CGEventTapEnable(RecordingEventTap, true);
        return event;
    }

    const CGEventFlags modifiers = kCGEventFlagMaskAlternate | kCGEventFlagMaskShift |
        kCGEventFlagMaskControl | kCGEventFlagMaskCommand;
    CGEventFlags required = kCGEventFlagMaskAlternate |
        (RecordingKeyShifted ? kCGEventFlagMaskShift : 0);
    if (type == kCGEventKeyDown && !NSApp.isActive &&
        (CGEventGetFlags(event) & modifiers) == required &&
        CGEventGetIntegerValueField(event, kCGKeyboardEventKeycode) == RecordingKeyCode &&
        !CGEventGetIntegerValueField(event, kCGKeyboardEventAutorepeat)) {
        dispatch_async(dispatch_get_main_queue(), ^{ RecordingShortcutPressed(); });
    }
    return event;
}

static void RemoveRecordingEventTap(void) {
    if (!RecordingEventTap) return;
    CFRunLoopRemoveSource(CFRunLoopGetMain(), RecordingEventSource, kCFRunLoopCommonModes);
    CFRelease(RecordingEventSource);
    CFMachPortInvalidate(RecordingEventTap);
    CFRelease(RecordingEventTap);
    RecordingEventSource = NULL;
    RecordingEventTap = NULL;
}

bool arrodes_monitor_recording_shortcut(int keyCode, bool shifted, bool requestPermission,
                                       void (*pressed)(void)) {
    if (keyCode < 0) {
        if (RecordingKeyMonitor) [NSEvent removeMonitor:RecordingKeyMonitor];
        RecordingKeyMonitor = nil;
        RemoveRecordingEventTap();
        return true;
    }

    RecordingKeyCode = (uint16_t)keyCode;
    RecordingKeyShifted = shifted;
    RecordingShortcutPressed = pressed;
    if (!RecordingKeyMonitor) {
        RecordingKeyMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown
                                                                   handler:^NSEvent *(NSEvent *event) {
            const NSEventModifierFlags modifiers = NSEventModifierFlagOption | NSEventModifierFlagShift |
                NSEventModifierFlagControl | NSEventModifierFlagCommand;
            NSEventModifierFlags required = NSEventModifierFlagOption |
                (RecordingKeyShifted ? NSEventModifierFlagShift : 0);
            if (event.keyCode != RecordingKeyCode || (event.modifierFlags & modifiers) != required) {
                return event;
            }
            if (!event.isARepeat) {
                dispatch_async(dispatch_get_main_queue(), ^{ RecordingShortcutPressed(); });
            }
            return nil;
        }];
    }

    bool allowed = true;
    if (@available(macOS 10.15, *)) {
        allowed = CGPreflightListenEventAccess() ||
            (requestPermission && IOHIDRequestAccess(kIOHIDRequestTypeListenEvent));
    }
    if (!allowed) {
        RemoveRecordingEventTap();
        return false;
    }
    if (RecordingEventTap) return true;
    CFMachPortRef tap = CGEventTapCreate(kCGSessionEventTap, kCGHeadInsertEventTap,
        kCGEventTapOptionListenOnly, CGEventMaskBit(kCGEventKeyDown), ObserveRecordingKey, NULL);
    if (!tap) return false;
    CFRunLoopSourceRef source = CFMachPortCreateRunLoopSource(NULL, tap, 0);
    if (!source) {
        CFMachPortInvalidate(tap);
        CFRelease(tap);
        return false;
    }
    RecordingEventTap = tap;
    RecordingEventSource = source;
    CFRunLoopAddSource(CFRunLoopGetMain(), source, kCFRunLoopCommonModes);
    return true;
}
