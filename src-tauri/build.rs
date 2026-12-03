fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/macos/notch_panel.m");
        println!("cargo:rerun-if-changed=src/macos/wallpaper.m");
        cc::Build::new()
            .file("src/macos/notch_panel.m")
            .file("src/macos/wallpaper.m")
            .flag("-fobjc-arc")
            .compile("arrodes_notch_panel");
        println!("cargo:rustc-link-lib=framework=AppKit");
        println!("cargo:rustc-link-lib=framework=CoreGraphics");
        println!("cargo:rustc-link-lib=framework=CoreText");
        println!("cargo:rustc-link-lib=framework=ImageIO");
        println!("cargo:rustc-link-lib=framework=QuartzCore");
    }

    tauri_build::build();
}
