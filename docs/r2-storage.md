# R2 题目图片存储

题目编辑页支持向已有 Cloudflare R2 桶上传图片，并把 `[!image:https://站点/api/media/images/随机文件名.webp]` 插入题干、选项或解析。JSON 批量导入还支持可选顶层 `resources` 内嵌图片；入库后仍保存正式链接，原有题库格式保持兼容。

## 绑定已有桶

在本地私有的 `worker/wrangler.jsonc` 顶层加入：

```json
"r2_buckets": [
  { "binding": "MEDIA_BUCKET", "bucket_name": "你的已有桶名" }
]
```

Worker 与桶须位于同一 Cloudflare 账号。直接使用 Worker R2 binding，不需要 Access Key、Secret Access Key、公开桶或图片自定义域。保留 `assets.run_worker_first: ["/api/*"]`，图片请求才能到达 Worker。

运行 `npm run build`，再通过项目已有的 `npm run deploy -w worker` 部署，使代码与绑定同时生效。在控制台单独加绑定后，后续 Wrangler 部署仍应使用包含此绑定的配置。

`wrangler dev` 默认使用本机模拟 R2，不会写入远程桶；测试使用独立假桶，不依赖部署配置。不配置绑定也能运行原有功能，上传和图片读取将返回 503。

## 使用

1. 管理员打开新增或编辑题目。
2. 在题干、总解析或对应选项下点击「上传图片」，选择文件。
3. 上传完成后自动插入图片标记并显示预览，再保存题目。

支持 PNG、JPEG、WebP、GIF、AVIF，单文件最大 5 MiB。服务端检查内容签名与声明格式。建议先压缩图片，长边控制在 1600 px 左右；不会自动生成缩略图。原有「插图」按钮仍可填写外部 HTTPS 图片地址。

上传接口是 `POST /api/admin/media`，只允许数据库中角色仍为 admin 的有效会话，沿用 Origin、JSON 与会话撤销校验。JSON 字段为 `type`（MIME）与 `data`（纯 base64，无 data URL 前缀）；响应提供 `key` 和绝对 `url`。使用 JSON 以保持现有 CSRF 与原生壳请求规则一致，base64 传输体积约增加三分之一。

## JSON 批量导入内嵌图片

完整出题步骤见 [JSON 出题指南](question-authoring-guide.md)。导入页下载的字段模板中，`_图片资源模板` 提供有效小图片示例；它是说明对象，须将其中 `resources` 和 `题目` 复制到顶层使用。2026-11-28 已使用真实 20 图/20 题完成 [线上验收](r2-online-verification-2026-11-28.md)。

可直接试用 [内嵌图片示例](questions-with-resources.example.json)（包含一张 1×1 PNG，仅用于验证流程）。格式如下，`data` 需要填写真实图片的完整纯 base64，而不是省略号：

```json
{
  "resources": {
    "figure1": {
      "type": "image/png",
      "data": "图片的完整纯base64"
    }
  },
  "题目": [
    {
      "题型": "判断题",
      "题干": "观察图片，判断说法是否正确。\n[!image:resource:figure1|示意图]",
      "答案": "正确",
      "总解析": "这里也可以复用同一图片：[!image:resource:figure1]"
    }
  ]
}
```

资源名只允许英文字母、数字、下划线、点和连字符，长度 1–100；引用大小写须与资源名一致。`type` 使用 `image/png`、`image/jpeg`、`image/webp`、`image/gif` 或 `image/avif`，`data` 不含 `data:image/...;base64,` 前缀或换行。

题干、选项内容、选项解析、总解析的图片标记均可引用。原图和可选缩略图都支持资源引用，例如 `[!image:resource:original|示意图|resource:thumbnail]`；也可以混用已有 HTTPS 图片链接。普通文本中的 `resource:figure1` 不会替换；模块名等元数据不参与替换。

在「导入题库」选择 JSON → 校验预览 → 确认导入：

- 预览验证图片格式、内容签名、体积和资源引用，不写 R2 或题目数据库。
- 任一资源无效、引用缺失，或需要上传但没有 R2 绑定，都会阻止整份导入；修复后重新预览。
- 确认时只上传真正写入题目的资源；无效题目、跳过的重复题及未引用资源不触发上传。
- 图片按内容哈希生成稳定地址，同一内容重复导入可复用已存在对象；题目去重仍遵守所选的「只新增 / 跳过题干相同 / 按题号更新」策略。
- 所需图片全部上传成功后才开始写题目。若图片上传失败，不写入题目；已经上传的对象可能保留，重试时复用。R2 与 D1 没有跨服务事务，D1 写入失败也可能留下图片，且题目仍沿用原有分批写入行为。

单图最多 5 MiB，每份最多 50 个资源，全部资源解码后合计最多 10 MiB；包含 base64 和题目的整个请求最多 16 MiB，超限请拆分文件。前端已为导入延长等待时间；超时后请先检查实际导入结果，使用合适的去重策略再重试。

Windows PowerShell 可用下面命令复制一张图片的纯 base64，再粘贴到 `data` 字段（路径换成实际图片路径）：

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes('C:\images\figure1.png')) | Set-Clipboard
```

base64 只用于导入传输，不写入 D1。导出仍输出正式图片 URL，不重新打包为 `resources`，所以导出文件依赖原图片站点持续可访问。

## 可见性与已有数据

**上传的题目图片链接可公开访问，持有链接的人无需登录即可读取，不跟随模块权限。** 不要上传隐私材料。桶本身无需公开。

仅开放应用约定的 `images/UUID.扩展名` 路径；不会提供任意 key 读取、目录列表、覆盖或删除接口。编辑页上传用随机 UUID 命名；JSON 内嵌资源使用内容哈希生成相同形状的稳定文件名。原有文件保持不变。不要在同一桶的这个命名空间存放私密文件。

图片响应包含确定的图片 Content-Type、`X-Content-Type-Options: nosniff`、ETag 与长期不可变缓存。更新图片时重新上传得到新地址；不要手工覆盖旧 key。本站链接的域名必须是 HTTPS，现有题面解析器只接受 HTTPS；本地 HTTP 预览时生成的链接仅用于调试，不能作为线上题目图片地址。

上传和保存题目是两步操作，放弃编辑或上传后网络超时可能留下未引用图片。当前不自动清理，不删除旧图，避免破坏其他题目、导出文件或历史记录中的引用。需要清理时先备份并人工确认引用。
