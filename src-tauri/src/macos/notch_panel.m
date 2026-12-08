#import <AppKit/AppKit.h>
#import <Carbon/Carbon.h>
#import <CoreText/CoreText.h>
#import <ImageIO/ImageIO.h>
#import <QuartzCore/QuartzCore.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>

// The two paths use the same curve sequence so Core Animation can interpolate
// the outline, including the shoulders where it meets the top of the screen.
static id PanelOutline(CGSize body, CGFloat shoulder, CGFloat radius) {
    CGFloat left = -body.width / 2;
    CGFloat right = body.width / 2;
    CGFloat top = 0;
    CGFloat bottom = -body.height;
    CGFloat cornerControl = radius * 0.55228475;
    CGMutablePathRef path = CGPathCreateMutable();

    CGPathMoveToPoint(path, NULL, left - shoulder, top);
    CGPathAddLineToPoint(path, NULL, right + shoulder, top);
    CGPathAddCurveToPoint(path, NULL, right, top, right, top - shoulder * 0.5,
                         right, top - shoulder);
    CGPathAddLineToPoint(path, NULL, right, bottom + radius);
    CGPathAddCurveToPoint(path, NULL, right, bottom + radius - cornerControl,
                         right - radius + cornerControl, bottom, right - radius, bottom);
    CGPathAddLineToPoint(path, NULL, left + radius, bottom);
    CGPathAddCurveToPoint(path, NULL, left + radius - cornerControl, bottom,
                         left, bottom + radius - cornerControl, left, bottom + radius);
    CGPathAddLineToPoint(path, NULL, left, top - shoulder);
    CGPathAddCurveToPoint(path, NULL, left, top - shoulder * 0.5, left, top,
                         left - shoulder, top);
    CGPathCloseSubpath(path);
    return CFBridgingRelease(path);
}

// The space between the two menu-bar areas is the camera housing.
static NSRect CameraHousing(NSScreen *screen) {
    if (@available(macOS 12.0, *)) {
        NSRect left = screen.auxiliaryTopLeftArea;
        NSRect right = screen.auxiliaryTopRightArea;
        CGFloat height = screen.safeAreaInsets.top;
        CGFloat width = NSMinX(right) - NSMaxX(left);
        if (height > 0 && width > 0 && !NSIsEmptyRect(left) && !NSIsEmptyRect(right)) {
            return NSMakeRect(NSMaxX(left), NSMaxY(screen.frame) - height, width, height);
        }
    }
    return NSZeroRect;
}

static NSScreen *PreferredScreen(void) {
    NSArray<NSScreen *> *screens = NSScreen.screens;
    for (NSScreen *candidate in screens) {
        if (!NSIsEmptyRect(CameraHousing(candidate))) {
            return candidate;
        }
    }
    return screens.firstObject;
}

typedef void (*PanelChanged)(uint8_t kind);
typedef void (*DragChanged)(bool active, double x, double y);
typedef void (*FileDropped)(const uint8_t *paths, size_t length, double x, double y);
typedef void (*RecordingRequested)(bool);

static const uint8_t UploadPanel = 1;
static const uint8_t VoicePanel = 2;
static const uint8_t PodcastPanel = 3;
static const uint8_t LanReceivePanel = 4;
static const CGSize UploadSize = {550, 224};
static const CGSize PodcastSize = {248, 68};
static const CGSize LanReceiveSize = {348, 154};
static const NSTimeInterval PanelIdleTimeout = 5.0;
static const CGSize DropCueSize = {226, 82};
static const CGFloat DropCueTipX = 38;
static const CGFloat DropCueFontSize = 22;
static const NSUInteger DragPollsPerSecond = 40;

static NSFont *LoadDropCueFont(const uint8_t *bytes, size_t length) {
    if (!bytes || length == 0) return nil;
    NSData *data = [NSData dataWithBytes:bytes length:length];
    CGDataProviderRef provider = CGDataProviderCreateWithCFData((__bridge CFDataRef)data);
    if (!provider) return nil;
    CGFontRef graphicsFont = CGFontCreateWithDataProvider(provider);
    CGDataProviderRelease(provider);
    if (!graphicsFont) return nil;
    CTFontRef font = CTFontCreateWithGraphicsFont(graphicsFont, DropCueFontSize, NULL, NULL);
    CGFontRelease(graphicsFont);
    return CFBridgingRelease(font);
}

@interface ArrodesNotchPanel : NSObject <NSWindowDelegate, NSDraggingDestination>
- (instancetype)initWithContent:(NSWindow *)content
                    dropCueFont:(NSFont *)dropCueFont
                   panelChanged:(PanelChanged)panelChanged
                    dragChanged:(DragChanged)dragChanged
                    fileDropped:(FileDropped)fileDropped
             recordingRequested:(RecordingRequested)recordingRequested;
- (BOOL)setExpanded:(BOOL)expanded kind:(uint8_t)kind size:(CGSize)size;
- (BOOL)showIdlePanel;
- (void)setPodcastPlaying:(BOOL)playing;
- (void)setLanReceiveAvailable:(BOOL)available;
- (void)markContentReady:(uint8_t)kind;
- (void)toggleRecordingWithSize:(CGSize)size;
- (BOOL)requestRecordingWithSize:(CGSize)size startOnly:(BOOL)startOnly;
@end

@implementation ArrodesNotchPanel {
    NSPanel *_window;
    NSPanel *_dropTarget;
    NSPanel *_dropCue;
    NSWindow *_content;
    CAShapeLayer *_outline;
    CAShapeLayer *_dropCueArrow;
    NSTextField *_dropCueTitle;
    NSPasteboard *_dragPasteboard;
    NSScreen *_screen;
    NSRect _contentFrame;
    NSRect _dropArea;
    PanelChanged _panelChanged;
    DragChanged _dragChanged;
    FileDropped _fileDropped;
    RecordingRequested _recordingRequested;
    NSTimer *_idleTimer;
    id _activityMonitor;
    id _mouseDownMonitor;
    id _collapsedPath;
    CGSize _requestedSize;
    uint8_t _kind;
    uint8_t _readyContentKind;
    BOOL _expanded;
    BOOL _waitingForContent;
    BOOL _trackingFileDrag;
    BOOL _draggingFile;
    BOOL _globalFileDrag;
    BOOL _ignoreDragUntilMouseUp;
    BOOL _openedForDrag;
    BOOL _dropCueAccepting;
    BOOL _focusOnShow;
    BOOL _recordingTogglePending;
    BOOL _recordingStartOnly;
    NSTimeInterval _lastRecordingRequest;
    BOOL _podcastPlaying;
    BOOL _lanReceiveAvailable;
    BOOL _lanReceiveSuppressed;
    BOOL _mouseWasDown;
    BOOL _armedForDrag;
    NSInteger _idleDragChangeCount;
    NSUInteger _idleDragPolls;
    NSUInteger _transition;
}

- (instancetype)initWithContent:(NSWindow *)content
                    dropCueFont:(NSFont *)dropCueFont
                   panelChanged:(PanelChanged)panelChanged
                    dragChanged:(DragChanged)dragChanged
                    fileDropped:(FileDropped)fileDropped
             recordingRequested:(RecordingRequested)recordingRequested {
    self = [super init];
    if (self) {
        _content = content;
        _panelChanged = panelChanged;
        _dragChanged = dragChanged;
        _fileDropped = fileDropped;
        _recordingRequested = recordingRequested;

        _window = [[NSPanel alloc] initWithContentRect:NSMakeRect(0, 0, 1, 1)
                                            styleMask:NSWindowStyleMaskBorderless |
                                                      NSWindowStyleMaskNonactivatingPanel
                                              backing:NSBackingStoreBuffered
                                                defer:YES];
        _window.opaque = NO;
        _window.backgroundColor = NSColor.clearColor;
        _window.hasShadow = NO;
        _window.ignoresMouseEvents = YES;
        _window.hidesOnDeactivate = NO;
        _window.animationBehavior = NSWindowAnimationBehaviorNone;
        _window.level = NSStatusWindowLevel;
        _window.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces |
                                     NSWindowCollectionBehaviorFullScreenAuxiliary |
                                     NSWindowCollectionBehaviorStationary;

        _window.contentView.wantsLayer = YES;
        _outline = [CAShapeLayer layer];
        _outline.fillColor = NSColor.blackColor.CGColor;
        [_window.contentView.layer addSublayer:_outline];

        _content.level = _window.level + 1;
        _content.backgroundColor = NSColor.blackColor;
        _content.acceptsMouseMovedEvents = YES;
        _content.collectionBehavior = _window.collectionBehavior |
                                      NSWindowCollectionBehaviorIgnoresCycle;

        _dropTarget = [[NSPanel alloc] initWithContentRect:NSMakeRect(0, 0, 1, 1)
                                                styleMask:NSWindowStyleMaskBorderless |
                                                          NSWindowStyleMaskNonactivatingPanel
                                                  backing:NSBackingStoreBuffered
                                                    defer:YES];
        _dropTarget.opaque = NO;
        _dropTarget.backgroundColor = NSColor.clearColor;
        _dropTarget.hasShadow = NO;
        _dropTarget.hidesOnDeactivate = NO;
        _dropTarget.ignoresMouseEvents = YES;
        _dropTarget.level = _content.level + 1;
        _dropTarget.collectionBehavior = _content.collectionBehavior;
        _dropTarget.delegate = self;
        [_dropTarget registerForDraggedTypes:@[NSPasteboardTypeFileURL]];
        [self configureDropCueWithFont:dropCueFont];
        _dragPasteboard = [NSPasteboard pasteboardWithName:NSPasteboardNameDrag];
        _idleDragChangeCount = _dragPasteboard.changeCount;

        __weak ArrodesNotchPanel *weakSelf = self;
        NSTimer *timer = [NSTimer timerWithTimeInterval:1.0 / DragPollsPerSecond repeats:YES block:^(__unused NSTimer *timer) {
            [weakSelf pollFileDrag];
        }];
        [NSRunLoop.mainRunLoop addTimer:timer forMode:NSRunLoopCommonModes];
        _mouseDownMonitor = [NSEvent addGlobalMonitorForEventsMatchingMask:NSEventMaskLeftMouseDown
                                                                 handler:^(__unused NSEvent *event) {
            [weakSelf pollFileDrag];
        }];
        NSEventMask activityEvents = NSEventMaskMouseMoved | NSEventMaskScrollWheel |
            NSEventMaskLeftMouseDown | NSEventMaskLeftMouseUp | NSEventMaskLeftMouseDragged |
            NSEventMaskRightMouseDown | NSEventMaskRightMouseUp | NSEventMaskRightMouseDragged |
            NSEventMaskOtherMouseDown | NSEventMaskOtherMouseUp | NSEventMaskOtherMouseDragged |
            NSEventMaskKeyDown | NSEventMaskKeyUp | NSEventMaskFlagsChanged;
        _activityMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:activityEvents
                                                                handler:^NSEvent *(NSEvent *event) {
            if (event.type == NSEventTypeLeftMouseDown) [weakSelf pollFileDrag];
            if (event.window == content) [weakSelf resetIdleClose];
            return event;
        }];
        NSNotificationCenter *notifications = NSNotificationCenter.defaultCenter;
        [notifications addObserver:self selector:@selector(screenParametersChanged:)
                               name:NSApplicationDidChangeScreenParametersNotification object:nil];
        [notifications addObserver:self selector:@selector(contentDidBecomeKey:)
                               name:NSWindowDidBecomeKeyNotification object:_content];
        [self updateDropTargetFrame];
    }
    return self;
}

- (void)dealloc {
    if (_activityMonitor) [NSEvent removeMonitor:_activityMonitor];
    if (_mouseDownMonitor) [NSEvent removeMonitor:_mouseDownMonitor];
}

- (void)cancelIdleClose {
    [_idleTimer invalidate];
    _idleTimer = nil;
}

- (void)closeWhenIdle {
    _idleTimer = nil;
    if (!_expanded || !_content.isVisible || _draggingFile) return;

    // Let the file picker finish before dismissing its parent window.
    if (NSApp.modalWindow || _content.attachedSheet) {
        [self resetIdleClose];
        return;
    }
    [self showIdlePanel];
}

- (void)resetIdleClose {
    if (!_expanded || !_content.isVisible || _draggingFile || _kind != UploadPanel) return;
    if (_idleTimer) {
        _idleTimer.fireDate = [NSDate dateWithTimeIntervalSinceNow:PanelIdleTimeout];
        return;
    }

    __weak ArrodesNotchPanel *weakSelf = self;
    _idleTimer = [NSTimer timerWithTimeInterval:PanelIdleTimeout repeats:NO block:^(__unused NSTimer *timer) {
        [weakSelf closeWhenIdle];
    }];
    [NSRunLoop.mainRunLoop addTimer:_idleTimer forMode:NSRunLoopCommonModes];
}

- (void)contentDidBecomeKey:(NSNotification *)notification {
    [self resetIdleClose];
}

- (void)showExpandedContent {
    [_content orderFrontRegardless];
    [_dropCue orderOut:nil];
    if (_focusOnShow && NSApp.isActive && !_draggingFile) [_content makeKeyWindow];
    _focusOnShow = NO;
    [self resetIdleClose];
    if (_recordingTogglePending && _kind == VoicePanel && !_waitingForContent) {
        _recordingTogglePending = NO;
        _recordingRequested(_recordingStartOnly);
    }
}

- (void)configureDropCueWithFont:(NSFont *)font {
    _dropCue = [[NSPanel alloc] initWithContentRect:NSZeroRect
                                             styleMask:NSWindowStyleMaskBorderless |
                                                       NSWindowStyleMaskNonactivatingPanel
                                               backing:NSBackingStoreBuffered
                                                 defer:YES];
    _dropCue.opaque = NO;
    _dropCue.backgroundColor = NSColor.clearColor;
    _dropCue.hasShadow = NO;
    _dropCue.hidesOnDeactivate = NO;
    _dropCue.ignoresMouseEvents = YES;
    _dropCue.animationBehavior = NSWindowAnimationBehaviorNone;
    _dropCue.level = _dropTarget.level + 1;
    _dropCue.collectionBehavior = _dropTarget.collectionBehavior;

    NSView *cueView = _dropCue.contentView;
    cueView.wantsLayer = YES;
    _dropCueArrow = [CAShapeLayer layer];
    _dropCueArrow.fillColor = nil;
    _dropCueArrow.lineWidth = 2.3;
    _dropCueArrow.lineCap = kCALineCapRound;
    _dropCueArrow.lineJoin = kCALineJoinRound;
    CGMutablePathRef arrow = CGPathCreateMutable();
    CGPathMoveToPoint(arrow, NULL, 70, 34);
    CGPathAddCurveToPoint(arrow, NULL, 46, 33, 27, 47, DropCueTipX, 74);
    CGPathMoveToPoint(arrow, NULL, 26, 66);
    CGPathAddLineToPoint(arrow, NULL, DropCueTipX, 74);
    CGPathAddLineToPoint(arrow, NULL, 42, 60);
    _dropCueArrow.path = arrow;
    CGPathRelease(arrow);
    [cueView.layer addSublayer:_dropCueArrow];

    _dropCueTitle = [NSTextField labelWithString:@"拖到这里上传"];
    _dropCueTitle.font = font ?: [NSFont systemFontOfSize:DropCueFontSize weight:NSFontWeightMedium];
    _dropCueTitle.translatesAutoresizingMaskIntoConstraints = NO;
    [cueView addSubview:_dropCueTitle];
    [NSLayoutConstraint activateConstraints:@[
        [_dropCueTitle.leftAnchor constraintEqualToAnchor:cueView.leftAnchor constant:80],
        [_dropCueTitle.rightAnchor constraintLessThanOrEqualToAnchor:cueView.rightAnchor constant:-8],
        [_dropCueTitle.centerYAnchor constraintEqualToAnchor:cueView.centerYAnchor constant:-7],
    ]];
}

- (void)showDropCueAccepting:(BOOL)accepting {
    if (NSIsEmptyRect(_dropArea)) return;
    BOOL appearing = !_dropCue.isVisible;
    if (!appearing && _dropCueAccepting == accepting) return;
    _dropCueAccepting = accepting;
    _dropCueTitle.stringValue = accepting ? @"松开即可上传" : @"拖到这里上传";
    NSColor *color = accepting ? [NSColor colorWithSRGBRed:(130.0 / 255.0) green:(143.0 / 255.0) blue:1 alpha:1]
                               : [NSColor colorWithWhite:0.94 alpha:1];
    _dropCueTitle.textColor = color;
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    _dropCueArrow.strokeColor = color.CGColor;
    [CATransaction commit];

    if (!appearing) return;
    [_dropCue orderFrontRegardless];
    [_dropCueArrow removeAnimationForKey:@"drawArrow"];
    if (!NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) {
        CABasicAnimation *draw = [CABasicAnimation animationWithKeyPath:@"strokeEnd"];
        draw.fromValue = @0;
        draw.toValue = @1;
        draw.duration = 0.2;
        draw.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
        [_dropCueArrow addAnimation:draw forKey:@"drawArrow"];
    }
}

- (void)updateDropTargetFrame {
    NSScreen *screen = _expanded ? _screen : PreferredScreen();
    if (!screen) {
        _dropArea = NSZeroRect;
        [_dropCue orderOut:nil];
        [_dropTarget orderOut:nil];
        return;
    }
    NSRect frame = screen.frame;
    NSRect housing = CameraHousing(screen);
    BOOL hasHousing = !NSIsEmptyRect(housing);
    CGFloat center = hasHousing ? NSMidX(housing) : NSMidX(frame);
    CGFloat width = hasHousing ? NSWidth(housing) + 36 : 184;
    CGFloat header = MAX(NSHeight(housing), 26);
    CGFloat height = header + 34;
    NSRect notchArea = NSMakeRect(center - width / 2, NSMaxY(frame) - height, width, height);
    _dropArea = _expanded ? NSUnionRect(notchArea, _contentFrame) : notchArea;
    if (!NSEqualRects(_dropTarget.frame, _dropArea)) {
        [_dropTarget setFrame:_dropArea display:YES];
    }
    NSRect cueFrame = NSMakeRect(center - DropCueTipX,
                                NSMaxY(frame) - header - DropCueSize.height,
                                DropCueSize.width, DropCueSize.height);
    if (!NSEqualRects(_dropCue.frame, cueFrame)) {
        [_dropCue setFrame:cueFrame display:_dropCue.isVisible];
        _dropCueArrow.frame = _dropCue.contentView.bounds;
    }
    _dropCueArrow.contentsScale = screen.backingScaleFactor;
    if (!_dropTarget.isVisible) {
        [_dropTarget orderFrontRegardless];
    }
}

- (void)stopGlobalFileDrag {
    _globalFileDrag = NO;
    _ignoreDragUntilMouseUp = YES;
    [_dropCue orderOut:nil];
}

- (void)pollFileDrag {
    [self updateFileDragWithPrimaryButtonDown:(NSEvent.pressedMouseButtons & 1) != 0];
}

- (void)updateFileDragWithPrimaryButtonDown:(BOOL)down {
    BOOL changed = down != _mouseWasDown;
    if (changed) {
        _mouseWasDown = down;
        // A press in our own panel must remain available to its controls.
        _armedForDrag = down && !NSMouseInRect(NSEvent.mouseLocation, _dropArea, NO);
        [self updateDropTargetInteraction];
    }

    if (!down) {
        // The drag pasteboard can retain the previous payload. Remember its
        // idle count and sample again after the source handles mouse-up.
        if (changed || ++_idleDragPolls >= DragPollsPerSecond) {
            _idleDragChangeCount = _dragPasteboard.changeCount;
            _idleDragPolls = changed ? DragPollsPerSecond - 1 : 0;
        }
        _globalFileDrag = NO;
        _ignoreDragUntilMouseUp = NO;
        if (!_draggingFile && _dropCue.isVisible) [_dropCue orderOut:nil];
        return;
    }
    if (_ignoreDragUntilMouseUp) return;
    if (!_globalFileDrag && _dragPasteboard.changeCount != _idleDragChangeCount) {
        _globalFileDrag = [_dragPasteboard availableTypeFromArray:@[NSPasteboardTypeFileURL]] != nil;
    }
    if (!_globalFileDrag) return;
    if (CGEventSourceKeyState(kCGEventSourceStateCombinedSessionState, kVK_Escape)) {
        [self stopGlobalFileDrag];
        [self cancelFileDrag];
        return;
    }
    if (!_draggingFile && !_content.isVisible) [self showDropCueAccepting:NO];
}

- (void)updateDropTargetInteraction {
    BOOL acceptsDrag = _armedForDrag || _draggingFile;
    if (_dropTarget.ignoresMouseEvents == !acceptsDrag) return;
    // AppKit hit-tests the visible region of a clear window. A faint fill
    // gives the drop destination a hittable surface only during the gesture.
    _dropTarget.backgroundColor = acceptsDrag ? [NSColor colorWithWhite:0 alpha:0.01] : NSColor.clearColor;
    _dropTarget.ignoresMouseEvents = !acceptsDrag;
    [_dropTarget display];
}

- (void)screenParametersChanged:(NSNotification *)notification {
    [self cancelFileDrag];
    if (_expanded) {
        _screen = PreferredScreen();
        if (!_screen) {
            [self setExpanded:NO kind:0 size:CGSizeZero];
        } else {
            CGSize size = _requestedSize;
            _requestedSize = CGSizeZero;
            [self setExpanded:YES kind:_kind size:size];
        }
    } else if (_podcastPlaying) {
        [self showIdlePanel];
    }
    [self updateDropTargetFrame];
}

- (NSPoint)contentPointForScreenPoint:(NSPoint)screenPoint {
    return NSMakePoint(screenPoint.x - NSMinX(_contentFrame), NSMaxY(_contentFrame) - screenPoint.y);
}

- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)sender {
    _trackingFileDrag = [sender.draggingPasteboard availableTypeFromArray:@[NSPasteboardTypeFileURL]] != nil;
    return [self draggingUpdated:sender];
}

- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)sender {
    if (!_trackingFileDrag || (sender.draggingSourceOperationMask & NSDragOperationCopy) == 0) {
        [self endFileDragFeedback];
        return NSDragOperationNone;
    }
    NSPoint screenPoint = [_dropTarget convertPointToScreen:sender.draggingLocation];
    if (!NSMouseInRect(screenPoint, _dropArea, NO)) {
        [self endFileDragFeedback];
        return NSDragOperationNone;
    }

    BOOL wasExpanded = _expanded && _kind != PodcastPanel && _kind != LanReceivePanel;
    if ((!_expanded || _kind != UploadPanel) &&
        ![self setExpanded:YES kind:UploadPanel size:UploadSize]) {
        return NSDragOperationNone;
    }
    if (!wasExpanded) _openedForDrag = YES;
    if (!_draggingFile) {
        _draggingFile = YES;
        [self cancelIdleClose];
    }
    if (!_content.isVisible) [self showDropCueAccepting:YES];
    NSPoint point = [self contentPointForScreenPoint:screenPoint];
    _dragChanged(true, point.x, point.y);
    return NSDragOperationCopy;
}

- (void)endFileDragFeedback {
    [_dropCue orderOut:nil];
    if (!_draggingFile) return;
    _draggingFile = NO;
    [self updateDropTargetInteraction];
    _dragChanged(false, 0, 0);
    [self resetIdleClose];
}

- (void)endFileDrag {
    _trackingFileDrag = NO;
    _openedForDrag = NO;
    [self endFileDragFeedback];
}

- (void)cancelFileDrag {
    BOOL shouldClose = _openedForDrag;
    [self endFileDrag];
    if (shouldClose) [self showIdlePanel];
}

- (void)draggingExited:(id<NSDraggingInfo>)sender {
    [self cancelFileDrag];
    if (_globalFileDrag && !_content.isVisible) [self showDropCueAccepting:NO];
}

- (void)draggingEnded:(id<NSDraggingInfo>)sender {
    [self stopGlobalFileDrag];
    [self cancelFileDrag];
}

- (BOOL)performDragOperation:(id<NSDraggingInfo>)sender {
    NSPoint screenPoint = [_dropTarget convertPointToScreen:sender.draggingLocation];
    if (!_draggingFile || !NSMouseInRect(screenPoint, _dropArea, NO)) return NO;
    NSArray<NSURL *> *urls = [sender.draggingPasteboard
        readObjectsForClasses:@[NSURL.class]
                      options:@{NSPasteboardURLReadingFileURLsOnlyKey: @YES}];
    NSPoint point = [self contentPointForScreenPoint:screenPoint];
    // Pass the filesystem bytes for every URL, separated by NUL.
    NSMutableData *paths = [NSMutableData data];
    for (NSURL *url in urls) {
        const char *path = url.filePathURL.fileSystemRepresentation;
        if (path) [paths appendBytes:path length:strlen(path) + 1];
    }

    [self stopGlobalFileDrag];
    [self endFileDrag];
    _fileDropped(paths.bytes, paths.length, point.x, point.y);
    return paths.length > 0;
}

- (id)prepareExpandedPathForSize:(CGSize)size fromPath:(CGPathRef)currentPath {
    NSRect frame = _screen.frame;
    NSRect housing = CameraHousing(_screen);
    BOOL hasHousing = !NSIsEmptyRect(housing);
    CGFloat center = hasHousing ? NSMidX(housing) : NSMidX(frame);
    CGFloat availableWidth = 2 * MIN(center - NSMinX(frame), NSMaxX(frame) - center);
    CGSize expanded = CGSizeMake(MIN(MAX(size.width, MAX(1, housing.size.width)),
                                     availableWidth - 24),
                                 MIN(MAX(size.height, housing.size.height + 1), frame.size.height - 2));
    CGFloat shoulder = MIN(12, MIN(expanded.width / 4, expanded.height / 3));
    CGFloat radius = MIN(24, MIN(expanded.width / 2, expanded.height - shoulder));
    id expandedPath = PanelOutline(expanded, shoulder, radius);
    if (hasHousing) {
        // Tuck the last frame inside the hardware so orderOut cannot cut a visible edge.
        CGSize collapsed = CGSizeMake(housing.size.width - 12, housing.size.height - 3);
        _collapsedPath = PanelOutline(collapsed, 4, 10);
    } else {
        _collapsedPath = PanelOutline(CGSizeMake(MIN(170, expanded.width), 0), 0, 0);
    }

    // Fit both endpoints so a resize never clips the still-visible outline.
    CGRect currentBounds = currentPath ? CGPathGetBoundingBox(currentPath) : CGRectZero;
    CGSize canvas = CGSizeMake(MAX(expanded.width + 2 * shoulder, currentBounds.size.width),
                               MAX(expanded.height, currentBounds.size.height) + 2);
    [_window setFrame:NSMakeRect(center - canvas.width / 2, NSMaxY(frame) - canvas.height,
                                 canvas.width, canvas.height)
              display:NO];
    BOOL podcast = _kind == PodcastPanel;
    BOOL compact = _kind == VoicePanel || _kind == LanReceivePanel || podcast;
    CGFloat header = MAX(NSHeight(housing), 26);
    CGFloat topInset = compact ? MIN(header + 3, expanded.height * (podcast ? 0.70 : 0.55))
                               : MIN(header + 10, expanded.height / 3);
    CGFloat sideInset = MIN(16, expanded.width / 5);
    CGFloat bottomInset = MIN(compact ? 3 : 16, expanded.height / 5);
    _contentFrame = NSMakeRect(center - expanded.width / 2 + sideInset,
                               NSMaxY(frame) - expanded.height + bottomInset,
                               expanded.width - 2 * sideInset,
                               expanded.height - topInset - bottomInset);
    [_content setFrame:_contentFrame display:NO];
    _outline.frame = _window.contentView.bounds;
    // Keep paths in top-center coordinates across changes to the window size.
    _outline.bounds = CGRectMake(-canvas.width / 2, -canvas.height, canvas.width, canvas.height);
    _outline.contentsScale = _screen.backingScaleFactor;
    return expandedPath;
}

- (BOOL)setExpanded:(BOOL)expanded kind:(uint8_t)kind size:(CGSize)size {
    BOOL contentJustBecameReady = _waitingForContent && _readyContentKind == kind;
    if (_expanded == expanded &&
        (!expanded || (_kind == kind && CGSizeEqualToSize(_requestedSize, size) && !contentJustBecameReady))) {
        return YES;
    }
    BOOL opening = expanded && !_window.isVisible;
    if (expanded && !_expanded) {
        _screen = PreferredScreen();
        if (!_screen) {
            return NO;
        }
    }

    BOOL passive = expanded && kind == PodcastPanel;
    _focusOnShow = expanded && !passive && (_focusOnShow || _content.isKeyWindow);
    [self cancelIdleClose];
    if (_kind != UploadPanel && _kind != 0 && (!expanded || kind != _kind) &&
        _readyContentKind == _kind) {
        _readyContentKind = 0;
    }
    if ((_kind == PodcastPanel) != passive) [_content orderOut:nil];
    _content.ignoresMouseEvents = passive;
    _expanded = expanded;
    _kind = expanded ? kind : 0;
    if (_kind != VoicePanel) _recordingTogglePending = NO;
    NSUInteger transition = ++_transition;
    CAShapeLayer *presentation = (CAShapeLayer *)_outline.presentationLayer;
    id currentPath = opening ? nil : (__bridge id)(presentation.path ?: _outline.path);
    BOOL reduceMotion = NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;

    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    id targetPath = _collapsedPath;
    if (expanded) {
        _requestedSize = size;
        targetPath = [self prepareExpandedPathForSize:size fromPath:(__bridge CGPathRef)currentPath];
    } else {
        [self endFileDrag];
        [_content orderOut:nil];
    }
    [self updateDropTargetFrame];
    _panelChanged(_kind);

    // Keep the drop target available during startup, but reveal the outline
    // only when its web content has committed the requested component.
    _waitingForContent = expanded && _readyContentKind != kind;
    if (_waitingForContent || (!expanded && !_window.isVisible)) {
        [CATransaction commit];
        return YES;
    }

    _outline.path = (__bridge CGPathRef)targetPath;
    if (reduceMotion) {
        [_outline removeAnimationForKey:@"path"];
        if (expanded) {
            [_window orderFrontRegardless];
            [self showExpandedContent];
        } else {
            [_window orderOut:nil];
        }
    } else {
        CABasicAnimation *animation = [CABasicAnimation animationWithKeyPath:@"path"];
        animation.fromValue = currentPath ?: _collapsedPath;
        animation.toValue = targetPath;
        animation.duration = expanded ? 0.44 : 0.30;
        animation.timingFunction = expanded
            ? [CAMediaTimingFunction functionWithControlPoints:0.24 :0.20 :0.22 :1.0]
            : [CAMediaTimingFunction functionWithControlPoints:0.33 :0.0 :0.50 :1.0];
        [CATransaction setCompletionBlock:^{
            if (self->_transition == transition) {
                if (expanded) {
                    [self showExpandedContent];
                } else {
                    [self->_window orderOut:nil];
                }
            }
        }];
        if (expanded) [_content orderOut:nil];
        [_outline addAnimation:animation forKey:@"path"];
    }
    if (opening) {
        [_window orderFrontRegardless];
    }
    [CATransaction commit];
    return YES;
}

- (void)markContentReady:(uint8_t)kind {
    if (kind != UploadPanel && _kind != kind) return;
    _readyContentKind = kind;
    if (_waitingForContent && _kind == kind) {
        [self setExpanded:YES kind:kind size:_requestedSize];
    }
}

- (BOOL)showIdlePanel {
    if (_lanReceiveAvailable && !_lanReceiveSuppressed) {
        return [self setExpanded:YES kind:LanReceivePanel size:LanReceiveSize];
    }
    if (_podcastPlaying) {
        return [self setExpanded:YES kind:PodcastPanel size:PodcastSize];
    }
    return [self setExpanded:NO kind:0 size:CGSizeZero];
}

- (void)setPodcastPlaying:(BOOL)playing {
    _podcastPlaying = playing;
    if (!_expanded || _kind == PodcastPanel) [self showIdlePanel];
}

- (void)setLanReceiveAvailable:(BOOL)available {
    _lanReceiveAvailable = available;
    _lanReceiveSuppressed = NO;
    if (available && (!_expanded || _kind == PodcastPanel)) {
        _focusOnShow = NO;
        [self showIdlePanel];
    } else if (!available && _kind == LanReceivePanel) {
        [self showIdlePanel];
    }
}

- (BOOL)setRequestedKind:(uint8_t)kind size:(CGSize)size {
    _openedForDrag = NO;
    _focusOnShow = kind != 0;
    if (kind == 0) {
        if (_kind == LanReceivePanel) _lanReceiveSuppressed = YES;
        [self endFileDrag];
        return [self showIdlePanel];
    }
    if (kind == LanReceivePanel) _lanReceiveSuppressed = NO;
    BOOL updated = [self setExpanded:YES kind:kind size:size];
    if (!updated) _focusOnShow = NO;
    if (updated && _focusOnShow && _content.isVisible) [self showExpandedContent];
    return updated;
}

- (void)toggleRecordingWithSize:(CGSize)size {
    // A raw key event and the system hotkey can both report the same press.
    NSTimeInterval now = NSProcessInfo.processInfo.systemUptime;
    if (now - _lastRecordingRequest < 0.15) return;
    _lastRecordingRequest = now;
    if (_recordingTogglePending && _kind == VoicePanel) {
        [self setRequestedKind:0 size:CGSizeZero];
        return;
    }
    [self requestRecordingWithSize:size startOnly:NO];
}

- (BOOL)requestRecordingWithSize:(CGSize)size startOnly:(BOOL)startOnly {
    _recordingTogglePending = YES;
    _recordingStartOnly = startOnly;
    BOOL updated = [self setRequestedKind:VoicePanel size:size];
    if (!updated) _recordingTogglePending = NO;
    return updated;
}
@end

static ArrodesNotchPanel *Panel;

void arrodes_initialize_notch_panel(void *content, const uint8_t *fontBytes, size_t fontLength,
                                   PanelChanged panelChanged,
                                   DragChanged dragChanged, FileDropped fileDropped,
                                   RecordingRequested recordingRequested) {
    Panel = [[ArrodesNotchPanel alloc] initWithContent:(__bridge NSWindow *)content
                                         dropCueFont:LoadDropCueFont(fontBytes, fontLength)
                                        panelChanged:panelChanged
                                         dragChanged:dragChanged
                                         fileDropped:fileDropped
                                  recordingRequested:recordingRequested];
}

bool arrodes_set_notch_panel(uint8_t kind, double width, double height) {
    return [Panel setRequestedKind:kind size:CGSizeMake(width, height)];
}

void arrodes_toggle_notch_recording(double width, double height) {
    [Panel toggleRecordingWithSize:CGSizeMake(width, height)];
}

bool arrodes_start_notch_recording(double width, double height) {
    return [Panel requestRecordingWithSize:CGSizeMake(width, height) startOnly:YES];
}

void arrodes_set_notch_podcast_playing(bool playing) {
    [Panel setPodcastPlaying:playing];
}

void arrodes_set_lan_receive_available(bool available) {
    [Panel setLanReceiveAvailable:available];
}

void arrodes_notch_panel_content_ready(uint8_t kind) {
    [Panel markContentReady:kind];
}

static CGImageSourceRef OpenImageSource(const char *path) {
    NSURL *url = [NSURL fileURLWithFileSystemRepresentation:path isDirectory:NO relativeToURL:nil];
    NSDictionary *options = @{(__bridge NSString *)kCGImageSourceShouldCache: @NO};
    return CGImageSourceCreateWithURL((__bridge CFURLRef)url, (__bridge CFDictionaryRef)options);
}

static CGImageRef CreateThumbnail(CGImageSourceRef source, size_t index, uint32_t maxSize) {
    NSDictionary *options = @{
        (__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
        (__bridge NSString *)kCGImageSourceCreateThumbnailWithTransform: @YES,
        (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize: @(maxSize),
    };
    return CGImageSourceCreateThumbnailAtIndex(source, index, (__bridge CFDictionaryRef)options);
}

static const char *ImageExtension(NSString *type) {
    if ([type isEqualToString:@"public.jpeg"]) return "jpg";
    if ([type isEqualToString:@"public.png"]) return "png";
    if ([type isEqualToString:@"com.compuserve.gif"]) return "gif";
    if ([type isEqualToString:@"org.webmproject.webp"]) return "webp";
    if ([type isEqualToString:@"public.avif"]) return "avif";
    if ([type isEqualToString:@"public.heic"]) return "heic";
    if ([type isEqualToString:@"public.heif"]) return "heif";
    if ([type isEqualToString:@"public.tiff"]) return "tiff";
    if ([type isEqualToString:@"com.microsoft.bmp"]) return "bmp";
    if ([type isEqualToString:@"com.microsoft.ico"]) return "ico";
    return NULL;
}

static BOOL CountThumbnailColors(CGImageRef thumbnail, uint32_t histogram[3][256]) {
    size_t width = CGImageGetWidth(thumbnail);
    size_t height = CGImageGetHeight(thumbnail);
    uint8_t *pixels = calloc(width * height, 4);
    if (!pixels) return NO;

    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef context = space ? CGBitmapContextCreate(pixels, width, height, 8, width * 4, space,
        kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big) : NULL;
    if (space) CGColorSpaceRelease(space);
    if (!context) {
        free(pixels);
        return NO;
    }

    CGContextSetBlendMode(context, kCGBlendModeCopy);
    CGContextDrawImage(context, CGRectMake(0, 0, width, height), thumbnail);
    CGContextRelease(context);

    for (size_t offset = 0; offset < width * height * 4; offset += 4) {
        unsigned int alpha = pixels[offset + 3];
        if (!alpha) continue;
        for (size_t channel = 0; channel < 3; ++channel) {
            unsigned int value = (pixels[offset + channel] * 255 + alpha / 2) / alpha;
            histogram[channel][MIN(value, 255)]++;
        }
    }
    free(pixels);
    return YES;
}

static NSDictionary *ImagePropertyDictionary(NSDictionary *properties, CFStringRef key) {
    id value = properties[(__bridge NSString *)key];
    return [value isKindOfClass:NSDictionary.class] ? value : nil;
}

static NSString *ImagePropertyText(NSDictionary *properties, CFStringRef key) {
    id value = properties[(__bridge NSString *)key];
    if (![value isKindOfClass:NSString.class]) return nil;
    NSString *text = [value stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    return text.length ? text : nil;
}

static NSNumber *ImagePositiveNumber(id value) {
    if (![value isKindOfClass:NSNumber.class]) return nil;
    double number = [value doubleValue];
    return isfinite(number) && number > 0 ? value : nil;
}

static NSNumber *ImageGPSCoordinate(id value, NSString *ref, NSString *positive,
                                    NSString *negative, double limit) {
    if (![value isKindOfClass:NSNumber.class]) return nil;
    double magnitude = fabs([value doubleValue]);
    if (!isfinite(magnitude) || magnitude > limit) return nil;
    if ([ref.uppercaseString isEqualToString:positive]) return @(magnitude);
    if ([ref.uppercaseString isEqualToString:negative]) return @(-magnitude);
    return nil;
}

static char *CopyCaptureMetadataJSON(NSDictionary *properties) {
    NSDictionary *tiff = ImagePropertyDictionary(properties, kCGImagePropertyTIFFDictionary);
    NSDictionary *exif = ImagePropertyDictionary(properties, kCGImagePropertyExifDictionary);
    NSDictionary *gps = ImagePropertyDictionary(properties, kCGImagePropertyGPSDictionary);
    NSDictionary *iptc = ImagePropertyDictionary(properties, kCGImagePropertyIPTCDictionary);
    NSMutableDictionary *capture = [NSMutableDictionary dictionary];

    capture[@"make"] = ImagePropertyText(tiff, kCGImagePropertyTIFFMake);
    capture[@"model"] = ImagePropertyText(tiff, kCGImagePropertyTIFFModel);
    capture[@"lens"] = ImagePropertyText(exif, kCGImagePropertyExifLensModel);
    NSString *capturedAt = ImagePropertyText(exif, kCGImagePropertyExifDateTimeOriginal);
    capture[@"capturedAt"] = capturedAt;
    if (@available(macOS 10.15, *)) {
        if (capturedAt) capture[@"utcOffset"] = ImagePropertyText(exif, kCGImagePropertyExifOffsetTimeOriginal);
    }

    capture[@"aperture"] = ImagePositiveNumber(exif[(__bridge NSString *)kCGImagePropertyExifFNumber]);
    capture[@"exposureSeconds"] = ImagePositiveNumber(exif[(__bridge NSString *)kCGImagePropertyExifExposureTime]);
    capture[@"focalLengthMm"] = ImagePositiveNumber(exif[(__bridge NSString *)kCGImagePropertyExifFocalLength]);
    id iso = exif[(__bridge NSString *)kCGImagePropertyExifISOSpeedRatings];
    if ([iso isKindOfClass:NSArray.class]) iso = [iso firstObject];
    NSNumber *isoNumber = ImagePositiveNumber(iso);
    double isoValue = isoNumber.doubleValue;
    if (isoNumber && isoValue <= UINT32_MAX && floor(isoValue) == isoValue) {
        capture[@"iso"] = @(isoNumber.unsignedIntValue);
    }

    NSNumber *latitude = ImageGPSCoordinate(gps[(__bridge NSString *)kCGImagePropertyGPSLatitude],
        ImagePropertyText(gps, kCGImagePropertyGPSLatitudeRef), @"N", @"S", 90);
    NSNumber *longitude = ImageGPSCoordinate(gps[(__bridge NSString *)kCGImagePropertyGPSLongitude],
        ImagePropertyText(gps, kCGImagePropertyGPSLongitudeRef), @"E", @"W", 180);
    if (latitude && longitude) {
        capture[@"latitude"] = latitude;
        capture[@"longitude"] = longitude;
    }
    NSMutableOrderedSet<NSString *> *location = [NSMutableOrderedSet orderedSet];
    const CFStringRef locationKeys[] = {
        kCGImagePropertyIPTCCountryPrimaryLocationName, kCGImagePropertyIPTCProvinceState,
        kCGImagePropertyIPTCCity, kCGImagePropertyIPTCSubLocation,
    };
    for (size_t i = 0; i < sizeof(locationKeys) / sizeof(locationKeys[0]); ++i) {
        NSString *part = ImagePropertyText(iptc, locationKeys[i]);
        if (part) [location addObject:part];
    }
    if (location.count) capture[@"location"] = [location.array componentsJoinedByString:@" · "];

    if (!capture.count) return NULL;
    NSData *json = [NSJSONSerialization dataWithJSONObject:capture options:0 error:NULL];
    NSString *text = json ? [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding] : nil;
    return text ? strdup(text.UTF8String) : NULL;
}

char *arrodes_read_capture_metadata(const char *path) {
    @autoreleasepool {
        CGImageSourceRef source = OpenImageSource(path);
        if (!source) return NULL;
        NSDictionary *properties = CFBridgingRelease(
            CGImageSourceCopyPropertiesAtIndex(source, CGImageSourceGetPrimaryImageIndex(source), NULL));
        CFRelease(source);
        return CopyCaptureMetadataJSON(properties);
    }
}

const char *arrodes_read_image_metadata(const char *path, uint32_t sampleSize,
                                         uint32_t *width, uint32_t *height,
                                         uint32_t histogram[3][256], char **capture) {
    @autoreleasepool {
        CGImageSourceRef source = OpenImageSource(path);
        if (!source) return NULL;

        const char *extension = ImageExtension((__bridge NSString *)CGImageSourceGetType(source));
        size_t index = CGImageSourceGetPrimaryImageIndex(source);
        NSDictionary *properties = extension ? CFBridgingRelease(
            CGImageSourceCopyPropertiesAtIndex(source, index, NULL)) : nil;
        uint32_t w = [properties[(__bridge NSString *)kCGImagePropertyPixelWidth] unsignedIntValue];
        uint32_t h = [properties[(__bridge NSString *)kCGImagePropertyPixelHeight] unsignedIntValue];
        NSUInteger orientation = [properties[(__bridge NSString *)kCGImagePropertyOrientation] unsignedIntegerValue];
        CGImageRef thumbnail = w && h ? CreateThumbnail(source, index, sampleSize) : NULL;
        CFRelease(source);

        if (!thumbnail) return NULL;
        BOOL counted = CountThumbnailColors(thumbnail, histogram);
        CGImageRelease(thumbnail);
        if (!counted) return NULL;

        BOOL rotated = orientation >= 5 && orientation <= 8;
        *width = rotated ? h : w;
        *height = rotated ? w : h;
        *capture = CopyCaptureMetadataJSON(properties);
        return extension;
    }
}

char *arrodes_create_image_thumbnail(const char *path, uint32_t maxSize) {
    @autoreleasepool {
        CGImageSourceRef source = OpenImageSource(path);
        if (!source) return NULL;
        CGImageRef thumbnail = CreateThumbnail(source, CGImageSourceGetPrimaryImageIndex(source), maxSize);
        CFRelease(source);
        if (!thumbnail) return NULL;

        NSMutableData *data = [NSMutableData data];
        CGImageDestinationRef destination = CGImageDestinationCreateWithData(
            (__bridge CFMutableDataRef)data, CFSTR("public.png"), 1, NULL);
        BOOL encoded = NO;
        if (destination) {
            CGImageDestinationAddImage(destination, thumbnail, NULL);
            encoded = CGImageDestinationFinalize(destination);
            CFRelease(destination);
        }
        CGImageRelease(thumbnail);
        if (!encoded) return NULL;
        return strdup([data base64EncodedStringWithOptions:0].UTF8String);
    }
}

void arrodes_free_image_string(char *value) {
    free(value);
}
