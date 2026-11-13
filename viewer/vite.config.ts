import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// /api 는 분석 서버(Spring Boot, 8080)로 넘긴다. 서버의 CORS 설정 없이도 같은 출처처럼 부를 수 있다.
const API = process.env.IMPACT_API ?? 'http://localhost:8080';

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true, proxy: { '/api': API } },
});
