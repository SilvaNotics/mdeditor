import { defineConfig } from 'vite';

export default defineConfig({
  build: { target: 'es2022' },
  plugins: [{
    name: 'katex-woff2-only',
    enforce: 'pre',
    transform(css, id) {
      if (!id.endsWith('/katex/dist/katex.min.css')) return;
      // The desktop WebViews support WOFF2. Keep one copy of each KaTeX font.
      return css.replace(/,url\(fonts\/KaTeX_[^)]+\.(?:woff|ttf)\) format\("[^"]+"\)/g, '');
    },
  }],
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
});
