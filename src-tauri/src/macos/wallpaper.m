#import <AppKit/AppKit.h>
#include <stdbool.h>

bool arrodes_set_desktop_wallpaper(void *window, const char *path) {
    NSWindow *galleryWindow = (__bridge NSWindow *)window;
    NSScreen *screen = galleryWindow.screen ?: NSScreen.screens.firstObject;
    if (!screen) return false;

    NSURL *url = [NSURL fileURLWithFileSystemRepresentation:path isDirectory:NO relativeToURL:nil];
    return [NSWorkspace.sharedWorkspace setDesktopImageURL:url
                                                 forScreen:screen
                                                   options:@{NSWorkspaceDesktopImageAllowClippingKey: @YES}
                                                     error:NULL];
}
