# 岭南小栈 · RC1 源码演练包

固定提交 8fbb9a71d60af76ad85f949a5bb8f27a822ab3e6，仓库 https://github.com/Iskuyal/lingnan-xiaozhan 。

使用 Node.js 24，在本目录依次执行 npm ci --ignore-scripts、npm run typecheck、npm run build。使用微信开发者工具导入 dist。此操作不会部署云函数。审核、模型、数据库权限及云开发环境需由维护者单独配置，包内不含密钥。

完整仓库的测试、个人课表夹具和历史证据不在子包内。运行全量测试和文档检查需检出上述固定提交。SOURCE-MANIFEST.json 登记了用于构建的文件及摘要。
