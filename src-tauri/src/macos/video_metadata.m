#import <AVFoundation/AVFoundation.h>
#import <AppKit/AppKit.h>
#include <math.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>

typedef struct {
    uint32_t width;
    uint32_t height;
    double duration;
} ArrodesVideoInfo;

static AVURLAsset *ArrodesVideoAsset(const char *path) {
    if (!path) return nil;
    NSString *text = [NSString stringWithUTF8String:path];
    if (!text.length) return nil;
    NSURL *url = [NSURL fileURLWithPath:text isDirectory:NO];
    if (!url) return nil;
    return [AVURLAsset URLAssetWithURL:url options:nil];
}


static NSString *VideoMetadataText(AVURLAsset *asset, NSString *identifierSuffix, NSString *commonKey) {
    for (AVMetadataItem *item in asset.metadata) {
        NSString *identifier = item.identifier;
        if ([identifier isKindOfClass:NSString.class] && [identifier hasSuffix:identifierSuffix]) {
            NSString *text = item.stringValue;
            if (text.length) return text;
        }
    }
    if (commonKey) {
        for (AVMetadataItem *item in asset.commonMetadata) {
            if ([item.commonKey isEqualToString:commonKey]) {
                NSString *text = item.stringValue;
                if (text.length) return text;
            }
        }
    }
    return nil;
}

// ISO 6709 looks like +36.7074+117.2344+067.044/ on iPhone captures.
static bool ParseISO6709(NSString *text, double *latitude, double *longitude) {
    const char *cursor = text.UTF8String;
    if (!cursor) return false;
    double values[3] = {0, 0, 0};
    size_t found = 0;
    while (*cursor && found < 3) {
        if (*cursor == '+' || *cursor == '-') {
            char *end = NULL;
            double value = strtod(cursor, &end);
            if (end == cursor) break;
            values[found++] = value;
            cursor = end;
        } else {
            cursor++;
        }
    }
    if (found < 2) return false;
    if (fabs(values[0]) > 90 || fabs(values[1]) > 180) return false;
    *latitude = values[0];
    *longitude = values[1];
    return true;
}

// The clip stores local capture time with an offset; the details pane reads EXIF style.
static bool ConvertCreationDate(NSString *text, NSString **capturedAt, NSString **utcOffset) {
    const char *cursor = text.UTF8String;
    if (!cursor) return false;
    int year, month, day, hour, minute, second;
    if (sscanf(cursor, "%4d-%2d-%2dT%2d:%2d:%2d", &year, &month, &day, &hour, &minute, &second) != 6) {
        return false;
    }
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 60) {
        return false;
    }
    *capturedAt = [NSString stringWithFormat:@"%04d:%02d:%02d %02d:%02d:%02d",
                   year, month, day, hour, minute, second];

    const char *zone = cursor + 19;
    *utcOffset = nil;
    if (*zone == 'Z') {
        *utcOffset = @"+00:00";
    } else if (*zone == '+' || *zone == '-') {
        int offsetHour, offsetMinute;
        if (sscanf(zone + 1, "%2d%2d", &offsetHour, &offsetMinute) >= 1) {
            if (zone[3] == ':' && offsetMinute == 0) {
                sscanf(zone + 4, "%2d", &offsetMinute);
            }
            if (*zone == '-' && offsetHour == 0 && offsetMinute == 0) {
                *utcOffset = @"+00:00";
            } else {
                *utcOffset = [NSString stringWithFormat:@"%c%02d:%02d", *zone, offsetHour, offsetMinute];
            }
        }
    }
    return true;
}

char *arrodes_read_video_capture_metadata(const char *path) {
    @autoreleasepool {
        AVURLAsset *asset = ArrodesVideoAsset(path);
        if (!asset) return NULL;
        NSMutableDictionary *capture = [NSMutableDictionary dictionary];

        NSString *make = VideoMetadataText(asset, @"com.apple.quicktime.make", AVMetadataCommonKeyMake);
        NSString *model = VideoMetadataText(asset, @"com.apple.quicktime.model", AVMetadataCommonKeyModel);
        if (make) capture[@"make"] = make;
        if (model) capture[@"model"] = model;

        NSString *creation = VideoMetadataText(asset, @"com.apple.quicktime.creationdate",
                                               AVMetadataCommonKeyCreationDate);
        NSString *capturedAt = nil;
        NSString *utcOffset = nil;
        if (creation) {
            if (ConvertCreationDate(creation, &capturedAt, &utcOffset)) {
                capture[@"capturedAt"] = capturedAt;
                if (utcOffset) capture[@"utcOffset"] = utcOffset;
            } else {
                capture[@"capturedAt"] = creation;
            }
        }

        NSString *location = VideoMetadataText(asset, @"com.apple.quicktime.location.ISO6709",
                                               AVMetadataCommonKeyLocation);
        double latitude = 0;
        double longitude = 0;
        if (location && ParseISO6709(location, &latitude, &longitude)) {
            // Clips carry coordinates only; the details pane renders them as the place.
            capture[@"latitude"] = @(latitude);
            capture[@"longitude"] = @(longitude);
        }

        if (!capture.count) return NULL;
        NSData *json = [NSJSONSerialization dataWithJSONObject:capture options:0 error:NULL];
        NSString *text = json ? [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding] : nil;
        return text ? strdup(text.UTF8String) : NULL;
    }
}

bool arrodes_read_video_info(const char *path, ArrodesVideoInfo *info) {
    @autoreleasepool {
        if (!info) return false;
        AVURLAsset *asset = ArrodesVideoAsset(path);
        if (!asset) return false;
        AVAssetTrack *track = [asset tracksWithMediaType:AVMediaTypeVideo].firstObject;
        if (!track) return false;

        // A rotated iPhone capture reports its natural size sideways.
        CGSize oriented = CGSizeApplyAffineTransform(track.naturalSize, track.preferredTransform);
        CGFloat width = fabs(oriented.width);
        CGFloat height = fabs(oriented.height);
        if (!isfinite(width) || !isfinite(height) || width < 1 || height < 1) return false;

        double duration = CMTimeGetSeconds(asset.duration);
        info->width = (uint32_t)llround(width);
        info->height = (uint32_t)llround(height);
        info->duration = isfinite(duration) && duration > 0 ? duration : 0;
        return true;
    }
}

static CGImageRef CopyVideoFrame(AVURLAsset *asset, double seconds, uint32_t maxSize) {
    AVAssetImageGenerator *generator = [AVAssetImageGenerator assetImageGeneratorWithAsset:asset];
    generator.appliesPreferredTrackTransform = YES;
    generator.maximumSize = CGSizeMake(maxSize, maxSize);
    generator.requestedTimeToleranceBefore = CMTimeMakeWithSeconds(0.5, 600);
    generator.requestedTimeToleranceAfter = CMTimeMakeWithSeconds(0.5, 600);

    CMTime time = CMTimeMakeWithSeconds(seconds > 0 ? seconds : 0, 600);
    CGImageRef image = [generator copyCGImageAtTime:time actualTime:NULL error:NULL];
    if (!image && seconds > 0) {
        image = [generator copyCGImageAtTime:kCMTimeZero actualTime:NULL error:NULL];
    }
    return image;
}

char *arrodes_create_video_thumbnail(const char *path, uint32_t maxSize) {
    @autoreleasepool {
        AVURLAsset *asset = ArrodesVideoAsset(path);
        if (!asset) return NULL;
        double duration = CMTimeGetSeconds(asset.duration);
        double sample = isfinite(duration) && duration > 1 ? 1.0 : 0.0;
        CGImageRef image = CopyVideoFrame(asset, sample, maxSize);
        if (!image) return NULL;

        NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithCGImage:image];
        CGImageRelease(image);
        // The upload strip renders PNG data URLs for both images and clips.
        NSData *png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
        if (!png) return NULL;
        return strdup([png base64EncodedStringWithOptions:0].UTF8String);
    }
}

bool arrodes_write_video_poster(const char *path, double seconds, uint32_t maxSize,
                                const char *destination) {
    @autoreleasepool {
        if (!destination) return false;
        AVURLAsset *asset = ArrodesVideoAsset(path);
        if (!asset) return false;
        CGImageRef image = CopyVideoFrame(asset, seconds, maxSize);
        if (!image) return false;

        NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithCGImage:image];
        CGImageRelease(image);
        NSData *jpeg = [bitmap representationUsingType:NSBitmapImageFileTypeJPEG
                                            properties:@{NSImageCompressionFactor : @0.82}];
        NSString *target = [NSString stringWithUTF8String:destination];
        if (!jpeg || !target.length) return false;
        return [jpeg writeToFile:target atomically:YES];
    }
}
