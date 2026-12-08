fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/macos/notch_panel.m");
        println!("cargo:rerun-if-changed=src/macos/permissions.m");
        println!("cargo:rerun-if-changed=src/macos/recording_shortcut.m");
        println!("cargo:rerun-if-changed=src/macos/wallpaper.m");
        println!("cargo:rerun-if-changed=src/macos/video_metadata.m");
        cc::Build::new()
            .file("src/macos/notch_panel.m")
            .file("src/macos/permissions.m")
            .file("src/macos/recording_shortcut.m")
            .file("src/macos/wallpaper.m")
            .file("src/macos/video_metadata.m")
            .flag("-fobjc-arc")
            // AVFoundation's synchronous asset accessors still work on current macOS.
            .flag("-Wno-deprecated-declarations")
            .compile("arrodes_notch_panel");
        println!("cargo:rustc-link-lib=framework=AppKit");
        println!("cargo:rustc-link-lib=framework=AVFoundation");
        println!("cargo:rustc-link-lib=framework=CoreGraphics");
        println!("cargo:rustc-link-lib=framework=CoreMedia");
        println!("cargo:rustc-link-lib=framework=CoreText");
        println!("cargo:rustc-link-lib=framework=ImageIO");
        println!("cargo:rustc-link-lib=framework=IOKit");
        println!("cargo:rustc-link-lib=framework=Network");
        println!("cargo:rustc-link-lib=framework=QuartzCore");
    }

    tauri_build::build();
}
