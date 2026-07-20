const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 8080;
const PLAYLIST_FILE = path.join(__dirname, 'playlist.json');

// MIME types lookup table
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const server = http.createServer((req, res) => {
  const method = req.method;
  const url = req.url;

  console.log(`[${new Date().toLocaleTimeString()}] ${method} ${url}`);

  // === API Endpoints ===

  // GET /api/playlist - อ่านเพลย์ลิสต์ส่งกลับไปให้หน้าเว็บ
  if (url === '/api/playlist' && method === 'GET') {
    fs.readFile(PLAYLIST_FILE, 'utf8', (err, data) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'ไม่สามารถอ่านไฟล์เพลย์ลิสต์ได้' }));
        return;
      }
      res.writeHead(200, { 
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*' // เผื่อการใช้งานข้ามโดเมน
      });
      res.end(data);
    });
    return;
  }

  // POST /api/playlist - เขียนทับไฟล์เพลย์ลิสต์ด้วยข้อมูลใหม่จากหน้า Admin
  if (url === '/api/playlist' && method === 'POST') {
    let body = '';
    
    req.on('data', chunk => {
      body += chunk.toString();
    });

    req.on('end', () => {
      try {
        // ตรวจสอบว่าข้อมูลที่ส่งมาเป็น JSON ที่ถูกต้องหรือไม่
        const playlistData = JSON.parse(body);
        
        if (!Array.isArray(playlistData)) {
          throw new Error('รูปแบบข้อมูลเพลย์ลิสต์ต้องเป็น Array');
        }

        // เขียนบันทึกทับไฟล์ playlist.json
        fs.writeFile(PLAYLIST_FILE, JSON.stringify(playlistData, null, 2), 'utf8', (err) => {
          if (err) {
            console.error('Error writing file:', err);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: 'ไม่สามารถบันทึกไฟล์ลงดิสก์ได้' }));
            return;
          }

          res.writeHead(200, { 
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*'
          });
          res.end(JSON.stringify({ success: true, message: 'บันทึกเพลย์ลิสต์เรียบร้อยแล้ว!' }));
        });

      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: `ข้อมูลผิดพลาด: ${err.message}` }));
      }
    });
    return;
  }

  // CORS Preflight request handling
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    res.end();
    return;
  }

  // === Static File Server ===
  
  // แปลง URL ให้เป็นเส้นทางไฟล์จริงบนเครื่อง (ป้องกัน Path Traversal ด้วยการใช้ path.normalize)
  let safeUrl = url.split('?')[0]; // ตัด query parameters ออก
  if (safeUrl === '/') {
    safeUrl = '/index.html';
  }

  const filePath = path.join(__dirname, safeUrl);

  // ป้องกันการเจาะอ่านไฟล์นอกโฟลเดอร์โปรเจกต์
  if (!filePath.startsWith(__dirname)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('403 Forbidden: การเข้าถึงไม่ได้รับอนุญาต');
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      // หากหาไฟล์ไม่พบ ให้แจ้ง 404
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<h1>404 Not Found</h1><p>ไม่พบไฟล์ที่คุณเรียกหาในเซิร์ฟเวอร์วิทยุ</p>');
      return;
    }

    // หามินิประเภทไฟล์จากนามสกุล
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    // ส่งไฟล์สตรีมกลับไปที่ไคลเอนต์
    res.writeHead(200, { 'Content-Type': contentType });
    const stream = fs.createReadStream(filePath);
    stream.pipe(res);
  });
});

server.listen(PORT, () => {
  console.log(`==================================================`);
  console.log(`📻 AetherRadio Local Server รันเสร็จสมบูรณ์แล้ว!`);
  console.log(`👉 วิทยุหลัก: http://localhost:${PORT}`);
  console.log(`👉 หน้าแอดมิน: http://localhost:${PORT}/admin.html`);
  console.log(`==================================================`);
});
