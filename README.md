# 雨课堂 AI 学习助手

一个用于 Chrome / Edge 的 Manifest V3 扩展。它会扫描雨课堂答题页中的题目，调用你配置的 OpenAI 兼容接口生成答案，并自动填写到页面。

## 功能

- 自动识别雨课堂答题页和同源 iframe
- 支持单选、判断、多选和文本题
- 分批调用模型，自动回填答案
- 可选在全部填写后自动交卷
- 手动题目解析、图片题目识别和错题记录
- API 配置保存在浏览器本地

## 安装

1. 下载或克隆本仓库。
2. 打开 Chrome 的 `chrome://extensions/`，或在 Edge 打开 `edge://extensions/`。
3. 开启“开发者模式”。
4. 点击“加载已解压的扩展程序”，选择本目录。
5. 打开扩展，填写接口地址、API Key 和模型名称。

## 接口配置

扩展使用 OpenAI 兼容的 `/chat/completions` 接口。基础地址示例：

```text
https://api.openai.com/v1
https://api.deepseek.com
https://dashscope.aliyuncs.com/compatible-mode/v1
```

填写完整聊天接口也可以直接使用。接口域名会在保存配置时申请访问权限。

## 使用

1. 打开雨课堂答题页。
2. 点击浏览器工具栏中的扩展图标，打开侧边栏。
3. 在“当前答题页”中查看扫描结果。
4. 点击“自动答题”，扩展会生成并填写答案。
5. 如需自动交卷，先勾选“全部填写后自动交卷”。

手动解析题目、上传题目图片和使用错题记录，可以在侧边栏的其他区域完成。

## 文件结构

```text
manifest.json   扩展清单
background.js   模型接口与消息处理
sidepanel.html  侧边栏页面
sidepanel.css   侧边栏样式
sidepanel.js    自动扫描、答题和交互逻辑
```

本项目无需构建，修改文件后在扩展管理页重新加载即可。
