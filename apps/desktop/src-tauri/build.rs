fn main() {
    println!("cargo:rerun-if-changed=../../../CMakeLists.txt");
    println!("cargo:rerun-if-changed=../../../include");
    println!("cargo:rerun-if-changed=../../../src");
    println!("cargo:rerun-if-env-changed=MDEDITOR_MD4C_SOURCE_DIR");
    let mut config = cmake::Config::new("../../..");
    config
        .define("MDEDITOR_BUILD_CLI", "OFF")
        .define("BUILD_TESTING", "OFF")
        .define("CMAKE_INSTALL_LIBDIR", "lib");
    if let Some(source) = std::env::var_os("MDEDITOR_MD4C_SOURCE_DIR") {
        config.define("FETCHCONTENT_SOURCE_DIR_MD4C", source);
    }
    let install = config.build();
    println!(
        "cargo:rustc-link-search=native={}",
        install.join("lib").display()
    );
    println!("cargo:rustc-link-lib=static=mdeditor_core");
    tauri_build::build();
}
