/* 配置模板：复制本文件为 config.js 并填写。
   config.js 已被 .gitignore 忽略，不会提交到仓库。 */
window.APP_CONFIG = {
  cloud: {
    // 云服务地址（部署后由平台下发）
    endpoint: 'https://your-app.example.host',
    // 登录中继地址，一般不用改
    oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
    // 云服务下发的公开密钥
    publishableKey: 'wbpk_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'
  },
  // 分享链接里的访问码，没有就留空
  sharecode: ''
};
