# Loon 插件仓库

静态插件索引页：<https://lwn666.github.io/plugins/>

- 数据来源：`Lwn666/loon-plugins` 仓库里所有 `.plugin` 文件
- 同步脚本：`scripts/sync-plugins.mjs`（GitHub Actions 每 6 小时跑一次，也可手动触发 `workflow_dispatch`）
- 页面：`index.html` + `app.js` + `styles.css` + `liquid-glass.js`，纯静态、无构建步骤
- 页面样式参考自 [xingjiu29/XinG9](https://github.com/xingjiu29/XinG9)

## 本地预览

```sh
python3 -m http.server 8080
# 打开 http://localhost:8080/
```

## 手动刷新索引

```sh
GITHUB_TOKEN=xxx node scripts/sync-plugins.mjs
```
