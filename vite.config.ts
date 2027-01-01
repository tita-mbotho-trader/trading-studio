import { defineConfig } from 'vite';
export default defineConfig({base:'./',build:{sourcemap:false,rollupOptions:{output:{manualChunks(id){
 if(!id.includes('/node_modules/'))return;
 if(id.includes('/@supabase/'))return 'supabase';
 if(id.includes('/lightweight-charts/')||id.includes('/fancy-canvas/'))return 'chart-engine';
}}}}});
