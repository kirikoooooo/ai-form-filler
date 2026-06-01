# 🤖 AI Form Filler — 智能表单填写

基于 DeepSeek AI 的 Chrome 浏览器扩展，一键智能填写网页上的任何表单。支持文本框、下拉框、复选框、单选框、文本域等所有常见表单元素，兼容 React / Vue / Angular 等现代前端框架。

---

## ✨ 功能特性

- **🧠 AI 智能填写**：自动识别表单字段的含义（姓名、邮箱、地址等），生成逼真的填充数据
- **🌐 多语言支持**：支持中文、English、日本語、한국어 四种语言的表单填写
- **🎭 多种填写风格**：
  - **真实模拟** — 生成如同真人在填写的逼真虚拟数据
  - **随机测试** — 生成随机测试数据，适合开发调试
  - **自定义角色** — 按指定身份（如 "35岁软件工程师，居住在北京"）填写表单
- **⚡ 框架兼容**：通过原生事件派发机制，正确触发 React / Vue / Angular 的响应式更新
- **🔍 智能字段检测**：自动提取页面中所有可填写的表单元素，包括标签、上下文、选项等
- **🎨 视觉反馈**：填写时每个字段有绿色高亮动画，清楚展示填写进度
- **🔒 数据安全**：API Key 和所有设置仅存储在浏览器本地，不上传到任何第三方
- **🗑️ 一键清空**：支持一键清空当前页面所有已填写的表单字段

---

## 📸 截图

### 插件主界面

![插件主界面](image.png)

### API Key 设置

![API Key 设置](image2.png)

---

## 🚀 安装方法

### 方式一：开发者模式加载（推荐）

1. 克隆或下载本项目到本地：

   ```bash
   git clone https://github.com/kirikoooooo/ai-form-filler.git
   ```

2. 打开 Chrome 浏览器，进入 `chrome://extensions/`
3. 打开右上角的 **「开发者模式」**
4. 点击 **「加载已解压的扩展程序」**
5. 选择项目根目录（包含 `manifest.json` 的文件夹）
6. 扩展图标会出现在浏览器工具栏中 ✨

### 方式二：Chrome 应用商店（待上架）

> 即将上架 Chrome Web Store，敬请期待。

---

## 🔧 使用说明

### 第一步：配置 API Key

1. 前往 [DeepSeek 开放平台](https://platform.deepseek.com/api_keys) 注册并获取 API Key
2. 点击浏览器工具栏中的扩展图标，弹出主界面
3. 点击底部的 **「⚙️ 设置 API Key」**
4. 粘贴你的 API Key（格式：`sk-...`）
5. 点击 **「🧪 测试连接」** 确认配置正确
6. 点击 **「💾 保存设置」**

### 第二步：填写表单

1. 打开任意包含表单的网页
2. 点击浏览器工具栏中的扩展图标
3. 在弹出的面板中，会显示检测到的表单字段数量
4. 根据需要选择 **语言** 和 **填写风格**
5. 点击 **「⚡ 智能填写表单」** 按钮
6. 观察表单逐个被填满 ✨

### 第三步：检查与调整

- 填写完成后，面板会显示成功/跳过/错误数量
- 如需重填，修改设置后再次点击「智能填写表单」
- 如需清空，点击 **「🗑️ 清空表单」** 即可

---

## ⚙️ 配置选项

| 选项 | 说明 | 可选值 |
|------|------|--------|
| **模型** | DeepSeek 模型版本 | `DeepSeek V4 Flash`（推荐） / `V4 Pro` |
| **语言** | 填写内容的语言 | 中文 / English / 日本語 / 한국어 |
| **填写风格** | 数据生成策略 | 真实模拟 / 随机测试 / 自定义角色 |
| **自定义角色** | 当风格为「自定义角色」时的角色描述 | 自由文本，如 "30岁的产品经理，居住在上海" |

---

## 🏗️ 项目结构

```
ai-form-filler/
├── manifest.json        # Chrome 扩展配置
├── background.js        # Service Worker — AI API 调用与提示词构建
├── content.js           # 内容脚本 — 表单检测与字段填充
├── popup.html           # 弹出面板页面
├── popup.js             # 弹出面板逻辑
├── popup.css            # 弹出面板样式
├── options.html         # 设置页面
├── options.js           # 设置页面逻辑
├── options.css          # 设置页面样式
├── icons/               # 扩展图标 (16/48/128)
├── image.png            # 插件界面截图
└── image2.png           # 设置界面截图
```

## 🔄 工作流程

```mermaid
sequenceDiagram
    participant User as 👤 用户
    participant Popup as 🖼️ 弹出面板
    participant Content as 📄 内容脚本
    participant BG as ⚙️ Service Worker
    participant AI as 🧠 DeepSeek API

    User->>Popup: 点击扩展图标
    Popup->>Content: 发送 extractFormFields
    Content->>Content: 扫描页面表单元素
    Content-->>Popup: 返回字段列表 + 统计

    User->>Popup: 点击「智能填写表单」
    Popup->>BG: 发送 fillForm（含表单数据）
    BG->>AI: POST 表单结构 + 提示词
    AI-->>BG: 返回 JSON 填充值
    BG->>BG: 解析 & 验证 AI 响应
    BG-->>Popup: 返回字段填充值
    Popup->>Content: 发送 fillFields
    Content->>Content: 逐个填写并派发事件
    Content-->>Popup: 返回填写结果
    Popup->>User: 显示成功/跳过/错误统计
```

---

## 🛡️ 隐私与安全

- **全部本地存储**：API Key、设置项通过 `chrome.storage.sync` 存储在浏览器本地
- **仅调用 DeepSeek API**：扩展仅与 `api.deepseek.com` 通信，无其他网络请求
- **最小权限**：仅申请 `activeTab`、`storage`、`scripting` 三个必要权限
- **不收集数据**：不追踪、不收集用户的任何浏览数据或填写内容

---

## 📋 支持的字段类型

| 表单元素 | 支持情况 |
|----------|----------|
| `<input type="text">` | ✅ |
| `<input type="email">` | ✅ |
| `<input type="password">` | ✅ |
| `<input type="tel">` | ✅ |
| `<input type="number">` | ✅ |
| `<input type="url">` | ✅ |
| `<input type="date">` | ✅ |
| `<input type="search">` | ✅ |
| `<input type="checkbox">` | ✅ |
| `<input type="radio">` | ✅ |
| `<textarea>` | ✅ |
| `<select>` / `<select multiple>` | ✅ |
| `<input type="hidden">` | ⛔ 跳过 |
| `<input type="submit/reset/button">` | ⛔ 跳过 |
| `disabled` / `readonly` 字段 | ⛔ 跳过 |

---

## 🤝 贡献

欢迎提交 Issue 和 Pull Request！

1. Fork 本仓库
2. 创建特性分支：`git checkout -b feature/amazing-feature`
3. 提交更改：`git commit -m 'feat: add amazing feature'`
4. 推送分支：`git push origin feature/amazing-feature`
5. 创建 Pull Request

---

## 📄 开源协议

MIT License

---

## 🙏 致谢

- [DeepSeek](https://deepseek.com/) — 提供强大的 AI 大模型 API
- 所有贡献者和用户
