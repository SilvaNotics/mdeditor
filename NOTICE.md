MDEditor
Copyright 2026 SilvaNotics

This product includes software developed by third parties. Their notices and license texts
are in third_party/ and are shipped with every binary in the licenses/ directory beside the
executable:

  MD4C v0.6.0                 MIT              third_party/licenses/MD4C-LICENSE.txt
  Pele 1.13                   MIT              third_party/licenses/Pele-LICENSE.txt
  Highlight.js 11.11          BSD-3-Clause     third_party/licenses/Highlight.js-LICENSE.txt
  KaTeX fonts 0.18            SIL OFL 1.1      third_party/licenses/KaTeX-fonts-OFL.txt
  Tauri asset protocol        MIT / Apache-2.0 third_party/licenses/Tauri-asset-plugin-*.txt
  Catppuccin palette          MIT              third_party/licenses/Catppuccin-LICENSE.txt
  Nord palette                MIT              third_party/licenses/Nord-LICENSE.txt
  Tokyo Night palette         Apache-2.0       third_party/licenses/Tokyo-Night-LICENSE.txt
  Gruvbox palette             MIT/X11          third_party/licenses/Gruvbox-LICENSE.txt

Every Rust and npm dependency of the desktop build is listed, with its license text, in the
generated file third_party/licenses/DEPENDENCIES.txt.

The interactive C CLI also uses utf8proc v2.10.0 (MIT and Unicode data notice), Tree-sitter
v0.25.10 (MIT, with Unicode/ICU data notices), and tree-sitter-markdown v0.5.3 (MIT).
The CLI's CMake install includes their upstream notices in share/mdeditor/licenses/;
these dependencies are not linked into the desktop application. Wide ncurses is provided by
the operating system. See third_party/README.md for the CLI notice filenames.
