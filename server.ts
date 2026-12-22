import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true }));

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  // 仿真业务接口：供前端在线靶场及真实 Chrome 插件进行 fetch / XHR 实测
  app.get('/api/v1/user/profile', async (req, res) => {
    await sleep(22);
    res.json({
      code: 0,
      data: {
        uid: 'u_90812',
        name: 'Linus Chen',
        role: String(req.query.role || 'developer'),
        tenant: String(req.query.tenant || 'core-platform')
      }
    });
  });

  app.get('/api/v1/orders', async (_req, res) => {
    await sleep(28);
    res.json({
      code: 0,
      data: {
        total: 6,
        list: [10201, 10202, 10203, 10204, 10205, 10206]
      }
    });
  });

  app.get('/api/v1/orders/:orderId', async (req, res) => {
    await sleep(18 + (Number(req.params.orderId) % 25));
    res.json({
      code: 0,
      data: {
        orderId: req.params.orderId,
        include: req.query.include || 'summary',
        amount: 29900,
        status: 'PAID'
      }
    });
  });

  app.post('/api/v1/sku/detail', async (req, res) => {
    await sleep(24);
    res.json({
      code: 0,
      data: {
        skuId: req.body?.skuId || 'SKU-UNKNOWN',
        warehouse: req.body?.warehouse || 'CN-EAST-1',
        stock: 142
      }
    });
  });

  app.get('/api/v1/notifications/unread', async (_req, res) => {
    await sleep(16);
    res.json({
      code: 0,
      data: {
        unreadCount: 3,
        checkedAt: Date.now()
      }
    });
  });

  app.get('/api/v1/audit/item/:uuid', async (req, res) => {
    await sleep(20);
    res.json({
      code: 0,
      data: {
        uuid: req.params.uuid,
        verified: true
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
