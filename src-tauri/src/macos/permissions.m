#import <AVFoundation/AVFoundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <IOKit/hidsystem/IOHIDLib.h>
#import <Network/Network.h>
#import <dns_sd.h>

// These values match PermissionStatus in permissions.rs.
typedef enum : int {
    PermissionPending,
    PermissionGranted,
    PermissionSettings,
    PermissionNotRequired,
    PermissionUnverified,
} PermissionStatus;

int arrodes_microphone_permission(void) {
    if (@available(macOS 10.14, *)) {
        switch ([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio]) {
            case AVAuthorizationStatusAuthorized: return PermissionGranted;
            case AVAuthorizationStatusNotDetermined: return PermissionPending;
            default: return PermissionSettings;
        }
    }
    return PermissionNotRequired;
}

void arrodes_request_microphone_permission(void *context, void (*complete)(void *, int)) {
    if (@available(macOS 10.14, *)) {
        [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio completionHandler:^(BOOL granted) {
            complete(context, granted ? PermissionGranted : PermissionSettings);
        }];
    } else {
        complete(context, PermissionNotRequired);
    }
}

int arrodes_input_monitoring_permission(bool request) {
    if (@available(macOS 10.15, *)) {
        if (CGPreflightListenEventAccess()) return PermissionGranted;
        // Request through IOKit so macOS can register the app under Input Monitoring.
        if (request) {
            return IOHIDRequestAccess(kIOHIDRequestTypeListenEvent)
                ? PermissionGranted : PermissionSettings;
        }
        return PermissionPending;
    }
    return PermissionNotRequired;
}

bool arrodes_local_network_permission_required(void) {
    if (@available(macOS 15.0, *)) return true;
    return false;
}

API_AVAILABLE(macos(15.0))
static int CheckLocalNetworkPermission(void) {
    @autoreleasepool {
        nw_browse_descriptor_t descriptor = nw_browse_descriptor_create_bonjour_service(
            "_arrodes._tcp", "local.");
        nw_browser_t browser = nw_browser_create(descriptor, NULL);
        if (!browser) return PermissionUnverified;

        dispatch_queue_t queue = dispatch_queue_create("com.arrodes.permissions.bonjour", NULL);
        dispatch_semaphore_t resultReady = dispatch_semaphore_create(0);
        __block PermissionStatus status = PermissionUnverified;
        nw_browser_set_queue(browser, queue);
        nw_browser_set_state_changed_handler(browser, ^(nw_browser_state_t state, nw_error_t error) {
            if (state == nw_browser_state_ready) {
                status = PermissionGranted;
                dispatch_semaphore_signal(resultReady);
            } else if ((state == nw_browser_state_waiting || state == nw_browser_state_failed) &&
                       error && nw_error_get_error_domain(error) == nw_error_domain_dns &&
                       nw_error_get_error_code(error) == kDNSServiceErr_PolicyDenied) {
                status = PermissionSettings;
                // Keep browsing briefly so the first system prompt can grant this operation.
            } else if (state == nw_browser_state_failed) {
                dispatch_semaphore_signal(resultReady);
            }
        });
        nw_browser_start(browser);
        dispatch_semaphore_wait(resultReady, dispatch_time(DISPATCH_TIME_NOW, 1500 * NSEC_PER_MSEC));
        __block PermissionStatus result;
        dispatch_sync(queue, ^{
            result = status;
            nw_browser_cancel(browser);
        });
        return result;
    }
}

int arrodes_check_local_network_permission(void) {
    if (@available(macOS 15.0, *)) return CheckLocalNetworkPermission();
    return PermissionNotRequired;
}
