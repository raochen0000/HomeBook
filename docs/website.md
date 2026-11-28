# HomeBook 官网维护

`website/` 是不需要构建的静态站点：主页、用户协议、隐私政策和支持页面共用导航、页脚和语言设置。英文和简体中文按浏览器语言选择，访客可手动切换并保存在浏览器；未启用 JavaScript 时默认英文。首页包含生活场景宣传主图、预算与储蓄目标功能图解及十种家庭货币介绍。功能示例明确标注为示例，不作为 App 实际截图。App Store 上线地址确定后再添加下载链接。

协议正文以 `src/i18n/legal-copy.ts` 为准；修改 App 的协议时，应同步检查官网的中英文正文，不要仅更新其中一端。隐私信息还需与实际启用的服务商和数据处理情况核对。

## 发布

Cloudflare Pages 项目为 `homebook-official-site`。在 Workers & Pages 中打开该项目，选择 **Create a new deployment**，上传完整 `website/` 目录或以其内容为根目录的 ZIP，选择生产环境并部署。`index.html` 必须位于上传内容根目录。发布前可先选择预览环境验证；静态站点不需要构建或额外依赖。

## 发布前检查

- 在桌面和手机宽度检查首页、协议、隐私和支持页；检查导航、备案链接、邮箱链接及长文本排版。
- 从英文与中文浏览器分别访问，切换语言并在页面跳转和刷新后检查选择；禁用 JavaScript 时确认英文内容可读。
- 逐段对照 App 内的中英文协议，确认服务商、存储区域和账号删除说明准确；原有 `/terms.html`、`/privacy.html`、`/support.html` 继续可访问。
- 发布后分别检查正式域名和 `www` 域名上的所有页面、语言切换及链接。

## 视觉与素材

官网采用暖白背景、深蓝文字及雾蓝强调色，主标题使用衬线字。桌面以文案和主图并列，手机使用单列；页面保留清晰的导航、焦点样式和减少动态效果设置。

- `website/media/home-still-life.jpg`：通过内置 imagegen 生成的生活场景主图，已转换为 JPEG 以控制页面传输体积。
- `website/media/app-icon.png`：复用当前 App 图标的网页尺寸版本。
- 网站素材仅存放在 `website/`；当前 App 源码与原生配置没有引用这些素材。

主图生成提示词（内置工具模式）：

```text
Use case: ads-marketing. Asset type: premium editorial hero still-life photograph for HomeBook, an iPhone household bookkeeping app. Primary request: a beautifully art-directed, calm domestic still life representing a shared home and everyday financial planning. Scene: warm ivory tabletop against a pale blue-grey plaster wall, a small sculptural ceramic house with a blue roof, an open blank cream paper notebook with a pale blue bookmark, a clear glass vase with one delicate green branch, two understated ceramic cups, soft linen. Composition: horizontal landscape 3:2, objects clustered slightly to the right and center, elegant architectural arrangement, generous breathing room, low tabletop perspective, not flat lay. Lighting: natural morning sunlight entering from upper left, gentle long shadows, tactile paper and matte ceramic, subtle authentic film grain. Colors: powder blue, warm white, very light sage, pale oak. Polished editorial photography, quiet premium household brand aesthetic, realistically rendered materials, inviting and sophisticated. Constraints: no people, no hands, no phones, no screens, no letters or writing, no logos, no watermark, no currency or banknotes. This is an atmospheric website image, not an app screenshot.
```

## 本次验证（2026-11-28）

已在本地 Chrome 中检查四个页面 × 两种语言 × 1440 / 390 / 320 像素宽度，未发现横向溢出或首屏图片加载失败。已检查语言手动切换、页面跳转后的语言保持，以及对应页面标题切换。中英文协议正文已与 App 内容逐段对照。尚未进行 Safari / 真机检查；App Store 下载链接仍待确定。


## 生产发布记录（2026-11-28）

已发布至 Cloudflare Pages `homebook-official-site` 的生产环境。部署 ID：`f7563ef1-5187-4394-bc9f-d82e868a0dd1`，Cloudflare 返回部署成功。

正式地址：[homebook-app.com](https://homebook-app.com/) 和 [www.homebook-app.com](https://www.homebook-app.com/)。已核对两个域名下全部九个静态文件，均返回 HTTP 200，内容哈希与本地发布文件一致，覆盖四个页面、样式、语言脚本、主图、favicon 和备案图标。


## 透明 favicon

四个页面改用 `website/media/favicon-transparent.png`，背景与图形内部留白均透明，保留房屋、美元符号与账本的图形。网页内的 App 图标仍使用原素材。

使用内置 imagegen 从当前 App 图标提取，并以以下提示词清理透明边缘：

```text
Clean up this transparent icon for a very small browser favicon. Preserve exactly the outline geometry of the house, chimney, dollar sign, and open book. Remove ALL white speckles, cyan noise, halo, stray pixels, and matte residue outside the actual smooth icon strokes, including inside every open area. The result must be a crisp, clean single-color muted steel blue (#6C96AD) line icon with smoothly antialiased edges on fully transparent alpha background. No shadows, no glows, no metallic texture, no white fill, no background tile. Only the clean house-dollar-book symbol should have nontransparent pixels. Same shape and square composition.
```

透明 favicon 已部署到 Cloudflare 生产环境，部署 ID：`46a0799c-5b88-4b5e-be33-dff5c5d9a847`。本地检查 PNG 包含透明通道，四个页面均引用新路径。

两个正式域名的透明 favicon 均已返回 HTTP 200，内容与本地一致。此次全站复查中部分其他资源请求超时，未将全站检查记为全部通过。
