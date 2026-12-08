# 部署 / Deployment

`npm run build` 生成纯静态站点 `dist/`，可以放到任何静态托管（Nginx、Cloudflare Pages、Vercel、GitHub Pages）。

## 子路径

```bash
ATLAS_BASE=/words/ npm run build
```

## 远程 CDN 媒体分离（`VITE_ATLAS_BASE_URL`）

插画与音频合计约数百 MB。如果想把应用本身与大型媒体文件解耦（例如将 `public/atlas/` 上传到 Cloudflare R2、OSS、S3 或独立 CDN 域名），可在构建时配置 `VITE_ATLAS_BASE_URL`（或在自定义部署分支/反向代理中将 `/atlas/` 指向对象存储）：

```bash
VITE_ATLAS_BASE_URL=https://cdn.example.com/atlas npm run build
```

> 说明：如使用远程 CDN，请为 CDN 域名配置 `Access-Control-Allow-Origin` 响应头，并允许 `GET` / `HEAD` 及音频分段请求 `Range`。

## Nginx 示例

使用扁平的 `location =` 精确匹配规则，避免 `alias` 与嵌套 `location` 的路径陷阱：对入口文件（`index.html`、`sw.js`、`index.json`）禁用强缓存以便及时更新，对带内容哈希的 `/assets/` 开启长期不可变缓存。

```nginx
server {
    listen 80;
    server_name example.com;
    root /var/www/word-atlas;

    # 入口 HTML、Service Worker 与词库索引：每次校验更新
    location = /words/index.html {
        alias /var/www/word-atlas/index.html;
        add_header Cache-Control "no-cache";
    }

    location = /words/sw.js {
        alias /var/www/word-atlas/sw.js;
        add_header Cache-Control "no-cache";
    }

    location = /words/atlas/index.json {
        alias /var/www/word-atlas/atlas/index.json;
        add_header Cache-Control "no-cache";
    }

    # Vite 构建产物（带 content hash）：长期不可变缓存
    location ^~ /words/assets/ {
        alias /var/www/word-atlas/assets/;
        expires 1y;
        add_header Cache-Control "public, max-age=31536000, immutable";
    }

    # 其余静态资源与 SPA 回退
    location ^~ /words/ {
        alias /var/www/word-atlas/;
        try_files $uri $uri/ /words/index.html;
        expires 7d;
    }
}
```

## GitHub Pages

仓库带有 `.github/workflows/pages.yml`。在仓库 **Settings → Pages** 中将 Source 设为 **GitHub Actions**，然后到 **Actions → Deploy to GitHub Pages** 手动触发运行即可。工作流会自动根据仓库 Pages 路径设置构建前缀并发布 `dist/`。

## 本地开发排障与网络安全

### 端口 `5188` 被占用

`vite.config.ts` 默认配置了 `port: 5188` 且启用了 `strictPort: true`。如果端口已被其他进程占用，开发服务器会直接报错退出：

```bash
# 查看占用 5188 端口的进程（macOS / Linux）
lsof -i :5188

# 或临时指定其他端口启动
npx vite --port 5189
```

### IPv6 与监听地址安全提醒

- 如在纯 IPv6 或双栈网络中需要局域网设备访问，可显式使用双栈监听：
  ```bash
  npx vite --host ::
  ```
- **安全提示**：`vite.config.ts` 包含仅在本地开发/预览生效的 `.local/` 私有素材中间件。当你的工作目录存在 `.local/` 私有素材时，**不要默认监听 `0.0.0.0` 或 `::`**，以免向不信任的局域网暴露本地文件；请改用仅本机回环地址启动：
  ```bash
  npx vite --host 127.0.0.1
  ```

## 体积

插画与音频合计约数百 MB。建议在 CDN 后部署，或按需只发布 `thumb/` 和部分音频。
