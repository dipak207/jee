import { defineConfig } from 'vite';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  build: {
    rolldownOptions: {
      output: {
        assetFileNames: (asset) => asset.names.includes('eng.traineddata.gz')
          ? 'assets/ocr-[hash]/eng.traineddata.gz' : 'assets/[name]-[hash][extname]'
      }
    }
  },
  server: {
    proxy: { '/api': `http://127.0.0.1:${process.env.PORT || 3001}` }
  }
});
