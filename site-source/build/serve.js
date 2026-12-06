// Local static server for testing: node serve.js [dir] [port]
const http=require('http'),fs=require('fs'),path=require('path');
const R=path.resolve(process.argv[2]||path.join(__dirname,'../..')); const PORT=+(process.argv[3]||8091);
const T={'.html':'text/html; charset=utf-8','.js':'text/javascript','.webp':'image/webp','.woff2':'font/woff2','.css':'text/css'};
http.createServer((q,s)=>{let u=decodeURIComponent(q.url.split('?')[0]);
 let f=path.join(R,u); if(fs.existsSync(f)&&fs.statSync(f).isDirectory()) f=path.join(f,'index.html');
 if(!fs.existsSync(f)){s.writeHead(404);return s.end('not found');}
 const ext=path.extname(f), gz=/html|js|css/.test(ext)&&/gzip/.test(q.headers['accept-encoding']||'');s.writeHead(200,Object.assign({'content-type':T[ext]||'application/octet-stream','cache-control':'public, max-age=3600'},gz?{'content-encoding':'gzip'}:{}));const st=fs.createReadStream(f);(gz?st.pipe(require('zlib').createGzip()):st).pipe(s);}).listen(PORT);
