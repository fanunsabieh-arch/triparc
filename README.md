# 拾途 · TripArc

纯前端、本地优先（Local-First）的交互式旅行地图规划应用，支持 **Android / iOS 手机端 PWA 安装** 与 **零服务器好友分享**。

## 核心功能

- **矢量地图与弧线轨迹**：基于原生 `MapLibre GL JS` + `OpenFreeMap` 免费矢量底图（Liberty / Positron 一键切换），按天分色编号、二次贝塞尔方向弧线、Plan B 备选虚线点位、按天聚焦与列表双向联动。
- **零 Key 开箱搜索与链接直达**：内置 500ms 防抖 Photon 搜索、Google Maps 链接（`!3d...!4d...` / `@lat,lng`）与坐标直达正则解析、地图点选落点，可选本地配置免费 Geoapify Key 升级联想搜索与真实贴路折线缓存。
- **拖拽排期与效率工具**：支持同天/跨天/待选池拖拽排序、一键顺路排序（最近邻算法）、Plan B 备选切换、超 10 小时防特种兵预警、多币种汇率预算汇总，以及 Google / Naver / Apple 原生地图一键外跳。
- **好友行程分享**：纯前端压缩生成 `#share=...` 交互链接、自动优化扫码快读二维码、2x 高清行程长图海报 PNG、微信群精简文字版、JSON 备份导入、Markdown 与打印/存 PDF。
- **手机端安装（Android / iOS）**：支持三档可拖拽底部抽屉与 PWA 桌面安装，像原生 App 一样全屏运行。

## 本地运行

```bash
npm install
npm run dev
```

## GitHub Pages 自动部署

仓库已内置 `.github/workflows/deploy.yml`：
1. 将代码推送到 GitHub 仓库的 `main` 分支；
2. 进入仓库 **Settings → Pages**，将 **Build and deployment → Source** 设为 **GitHub Actions**；
3. 等待约 30 秒构建完成，即可通过 `https://<你的用户名>.github.io/<仓库名>/` 在手机与电脑访问。
