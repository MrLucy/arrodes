#import <AppKit/AppKit.h>
#include <stdbool.h>
#include <stdint.h>

static uint32_t DisplayID(NSScreen *screen) {
    return [screen.deviceDescription[@"NSScreenNumber"] unsignedIntValue];
}

void arrodes_list_wallpaper_displays(
    void *context,
    void (*visit)(void *, uint32_t, const char *, bool)
) {
    NSArray<NSScreen *> *screens = NSScreen.screens;
    for (NSScreen *screen in screens) {
        uint32_t displayID = DisplayID(screen);
        if (displayID == 0) continue;

        NSString *name = @"";
        if (@available(macOS 10.15, *)) {
            name = screen.localizedName;
        }
        visit(context, displayID, name.UTF8String ?: "", screen == screens.firstObject);
    }
}

typedef struct {
    size_t selected;
    size_t applied;
} WallpaperResult;

WallpaperResult arrodes_set_wallpaper_on_displays(const char *path, bool all, uint32_t displayID) {
    NSURL *url = [NSURL fileURLWithFileSystemRepresentation:path isDirectory:NO relativeToURL:nil];
    NSDictionary *options = @{NSWorkspaceDesktopImageAllowClippingKey: @YES};
    WallpaperResult result = {0, 0};
    for (NSScreen *screen in NSScreen.screens) {
        if (!all && DisplayID(screen) != displayID) continue;

        result.selected++;
        if ([NSWorkspace.sharedWorkspace setDesktopImageURL:url forScreen:screen options:options error:NULL]) {
            result.applied++;
        }
    }
    return result;
}
