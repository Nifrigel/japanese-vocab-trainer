import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Сборка в один HTML-файл: его можно открыть двойным щелчком, без сервера.
export default defineConfig({
  base: './',
  plugins: [viteSingleFile()],
});
