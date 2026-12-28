# Hearth 交接（2026-12-28，Claude → Codex）

> 项目规矩、目录、怎么验证：见仓库根目录 `AGENTS.md`。本档是**状态快照**，过时了就更新它。
> 本档经 Codex 只读审计（结论：要求修改），已按审计意见修订；分歧点见文末。

## 本机进度（下方为接手时快照）
- 新增账号删除函数和个人页入口。删除登录账号时外键级联删除资料。问卷通过 `04_save_journey.sql` 一次保存，同一设备重试相同答案复用待确认的提交编号。
- 聊天按时间和编号取最近 30 条，写入失败提示，记忆按已保存回复数跨会话计数。首页和个人页读取失败时显示资料暂不可用。
- 注册时确认年龄与条款，说明第三方处理。危机提示在本机匹配部分中英马来文短语，地区热线待定。冥想调试日志仅在开发环境输出。
- 重置密码需在申请设备打开邮件链接，后台放行 `hearth://reset-password`。已对齐 SDK 54 依赖，移除未使用的动画库。待真机验证。
- 上线需先核对生产外键和表结构，经批准执行 02、03、04，再部署 `delete-account` 和 `ember-chat`，验证真实登录、重置、删除及限额。
- 客户端聊天、记忆和画像请求只走登录后的服务端，移除失败重发，更新隐私说明。每条最多 4000 个 UTF-16 单位，最近最多 30 条合计 16000，服务端请求体最多 128 KiB。
- 服务端核验登录、拒绝匿名和未知操作。三类请求共用每账号滚动 60 秒 10 次、每天 100 次（协调世界时零点重置）。请求通过检查后扣一次，上游失败也计数。额度检查失败时拒绝调用。
- 尚未上线。本机已移除公开变量，仍需检查构建环境，轮换服务端密钥、撤销旧密钥并设消费上限。经批准先套用 `supabase/03_ember_quota.sql`，再部署函数、验证登录和拒绝路径、重新打包并真机回归。旧包仍有直连逻辑。
- 接手时的隐私说明与测试现状已变化，见 `app/privacy.tsx` 和 `tests/`。

## 接手时快照
App 主线功能都做完了，类型检查通过，还没上架。**上线前还有一批安全、数据、合规上的阻断项**（见 P0），另外有 Edwin 账号侧的设置和几个待他拍板的决定，声音克隆路线也还没定。

## 实测状态（2026-12-28，Claude 量的：本机命令 + Supabase 公开接口）
| 项目 | 状态 |
|---|---|
| 类型检查 | 通过（`tsc` 退出码 0） |
| 依赖 | 当天 `npm ci` 重装过（之前 `node_modules` 整个不见了）。`expo install --check` 报 8 个：其中 **5 个跨大版本不匹配**（expo-av 15→16、expo-linear-gradient 14→15、expo-secure-store 14→15、expo-status-bar 2→3、react-native-reanimated 3→4），**3 个只差补丁版本**（expo、expo-constants、expo-router） |
| 线上表 | `profiles`、`crossroads_answers`、`insights`、`chat_messages` 都在；**`user_memory` 不存在** |
| Edge Function `ember-chat` | 在线。**不带凭证会被拒（401），但只带 App 里公开的 anon key 就能调用**，等于任何人都能刷 AI 额度 |
| 登录方式 | 邮箱：开；Google：关；Apple：关；邮箱注册**不需要验证**（auto-confirm 开着） |
| 打包 | 有 `eas.json`，没打过包，EAS 项目还没关联 |
| 自动化测试 | 没有 |
| 密钥 | git 历史里没有任何真实 key（检查过）；`lib/config.example.ts` 里的是占位符 |
| SQL 套用记录 | 没有正式记录。按线上表推断：00 和 01 跑过，02 没跑 |

## 已完成（主要提交）
- `8e004d5` 套用 Stitch 设计稿（6 个页面），字体换成 Literata + DM Sans
- `35d2bdd` 完整 schema + RLS、修表名错误、AI key 移到 Edge Function、注册处理邮箱验证、忘记密码（只发邮件）、危机免责
- `27f7617` Profile 可用（改名、统计卡跳转、设置项）
- `bc1b1c2` App 内隐私政策 / 服务条款草稿、`app.json` bundle id、`eas.json`
- `df5f02c` Apple / Google 登录按钮（Supabase OAuth 网页流程，后台还没开）
- `e9b7e83` Ember 流式输出
- `df5b9b8` 冥想音频 WAV → m4a（6.6GB → 81MB）、英文标题
- `009bd4b` `aad3eb3` `01c2442` 冥想：自动下一首、全屏播放器、迷你播放器
- `282e719` 播放器底部被挡、睡眠定时、AI 开发降级（**这个降级就是 P0 第 1 项要删的**）
- `9697560` 后台播放配置（要 dev build 才生效）
- `6d33bb6` `fe31bc3` Ember：用用户的语言回复、不跑题；模型换成 `claude-sonnet-4-6`
- `5e90a1b` Ember 记忆：注入画像 + 长期记忆（`user_memory` 表还没建，所以现在存不下来）
- `9f6acf8` 启动页停留 2 秒

## 开发待办（建议顺序）
### P0 上线前必须
1. **客户端不能再有 Anthropic key。** `lib/claude.ts` 的降级是：Edge Function **任何错误**都会自动改用 `EXPO_PUBLIC_ANTHROPIC_KEY` 直连，生产环境也一样。要删除降级、提醒 Edwin 删掉 `.env` 里这一行，并且**换掉这把 key**（P0 完成的条件包括换 key）。另外，隐私政策现在写着「凭据不会暴露」，这跟实际不符。
2. **AI 接口防滥用。** 函数里要验证是**已登录用户**（拒绝只带 anon key 的请求），加每个用户的频率和每日上限、输入长度上限，未知的 `type` 直接拒绝（现在会被当成聊天处理）。请 Edwin 在 Anthropic 后台设消费上限。
3. **App 内删除账号和资料。** 有注册功能就必须能在 App 内删除账号（App Store 硬性规定），要连同 `crossroads_answers`、`insights`、`chat_messages`、`user_memory`、`profiles` 一起删。
4. **数据丢失风险。**
   - `crossroads.tsx` 的答案写入不检查错误，而且答案和画像结果是两次分开写入，可能出现「结果存了、答案没存」，重试时还会重复写入。改成一次事务（RPC）或检查错误并防重复。
   - `chat.tsx` 的用户消息、AI 回复、记忆写入都是发出去就不管，失败了界面也不会提示。
5. **聊天加载的是最早的 30 条。** 现在是按时间正序取 30 条，老用户会看不到最近的对话，AI 拿到的上下文也是错的。要改成按时间倒序取 30 条再反转。
6. **危机处理。** 目前不分地区，一律给马来西亚热线，而且完全依赖模型照 prompt 执行。需要 Edwin 先决定上架哪些国家，再做：按地区给热线，客户端也要有确定会触发的危机提示，不能只靠模型。
7. **依赖对齐**：`npm_config_cache=<临时目录> npx expo install --fix`，然后真机回归。`react-native-reanimated` 代码里已经不用，确认没有其他依赖后直接移除。
8. **忘记密码**：现在只会发邮件，点链接回不到 App 设新密码，要做重置页 + 深链。

### P1
- 注册时的同意流程：注册页要放服务条款和隐私政策链接、说明 AI 由第三方处理、确认年龄（条款写的是至少 13 岁）。
- 隐私政策要跟实际一致：画像结果是在本机算的，不会发给 AI（`generateInsight` 目前没有被调用）。
- `profiles`、`user_memory` 没有删除权限（RLS 没有 delete 策略），界面也没有「清除 Ember 的记忆」入口。
- 提示词注入：用户可以改名字，长期记忆也是模型生成的，两者都直接拼进 system prompt，可能被利用来绕过「不跑题」和危机护栏。要当作不可信数据处理（标明是用户资料、限长、过滤）。
- 记忆提炼「每 4 轮一次」只在同一次进入聊天页内计数，每次聊不到 4 轮的用户永远不会生成记忆。
- 查询吞错：`profile.tsx` 用 `count ?? 0`，`home.tsx` 把查询失败当成空数组，失败时都静默显示 0。
- 数据库改成正式迁移流程（现在是手动按编号跑 SQL，没有套用记录）。
- `expo-av` 在 SDK 54 已弃用 → 迁到 `expo-audio`（顺带做锁屏 / 通知栏播放控制）。
- 迷你播放器只在 Meditate 页里有效；做全局迷你播放器要把音频状态提到 Context。
- 冥想页有大量 `[AUDIO]` 调试日志，上线前关掉。
- 待 Edwin 决定：Tab 栏 6 个还是照设计稿 5 个；Ember 回复要不要禁止 emoji。
- Playlist、Notifications 现在只弹「即将推出」。
- 颜色：很多页面还在硬编码色值，逐步收敛到 `constants/colors.ts`。

### P2
- 现有 21 首冥想音频内容是中文，英文 App 需要英文内容（等声音克隆路线定下来）。

## 等 Edwin 在账号侧操作（开发做不了）
1. 跑 `supabase/02_user_memory.sql`（Ember 的长期记忆才存得下来）。
2. 换 GitHub token：remote URL 里嵌着 token → 重新生成，改用 `gh auth` 或系统钥匙串。
3. 换 Anthropic key（这把在客户端 `.env` 出现过），新 key 只放 Supabase secret；在 Anthropic 后台设消费上限。
4. OpenRouter：`lib/config.ts` 里还有一把不用的 key → 到 OpenRouter 后台作废，再删掉这个字段。
5. Supabase 上线前升级付费方案（免费版闲置会自动暂停，2026-11 暂停过一次）。
6. Google / Apple 登录：在 Google Cloud / Apple Developer 建凭据，再到 Supabase 打开；Redirect URLs 加 `hearth://auth-callback`。
7. Apple / Google 开发者账号、商店截图和描述；EAS 项目归谁、签名凭据怎么管。

## 待 Edwin 拍板的决定（接手的人缺这些信息）
- 上架哪些国家 → 决定危机热线、隐私法规（例如 GDPR）、年龄门槛。
- 用户年龄范围；法律主体；隐私政策和条款的真实联系邮箱与生效日期（还要请专业人士看过）。
- 资料保存多久、用户要求导出或删除时多久内处理；跟 Anthropic 的资料保留和跨境处理约定。
- 邮箱注册要不要验证（现在不验证）。
- bundle id `com.hearth.app` 要不要换（必须全球唯一）。
- 备份恢复、监控告警、AI 费用上限、AI 故障时 App 怎么表现。
- 声音授权：商业使用范围、期限、对方撤回授权怎么办；声音克隆走哪条路线（见下一节）。

## 声音克隆研发（下一阶段）
**目标**：用合作催眠师（已授权）的克隆声音，批量生产约 20 分钟的英文催眠音频。

**做过的事**
- 调研：ElevenLabs Professional、Play.ht、WellSaid、Fish Audio。fish-speech 的 Drama 3 是社区授权：年营收低于 50 万美元可商用，需要标注 "Built with Fish Audio"（要向 business@fish.audio 书面确认）。
- 横评：ElevenLabs 即时克隆跑通了。Fish 没跑成：API 账户没充值（平台送的 $1 不算充值额度，所以不能用 API 建声音模型）。
- Edwin 的结论：ElevenLabs 音色可以，但**念得太快、太生硬，不够「催眠」**。
- 量化了她的节奏（21.8 分钟示范录音）：每次连续说约 1.6 秒，停顿中位数 1.5 秒，每分钟停 16–18 次；诱导到深化逐渐变慢（说话占比 54% → 47%），唤醒时变快（68–76%，停顿 1.1 秒）。
- 试过：调语速和稳定度；后期拉长停顿、加混响、环境垫音、双耳节拍；按她的节奏逐句生成。**结果仍然生硬**。根因是 TTS 自带的朗读腔，逐句生成反而更机械。

**待 Edwin 决定走哪条路**
1. Fish Audio 测试（充值约 $5）：这类模型会照着参考录音的节奏和语气说，可能更像她。
2. 语音转语音：真人按节奏念，再换成她的音色（念的人的口音会保留）。
3. 催眠师本人直接录，我们只做后期（最像她）。
4. ElevenLabs Professional 克隆：要 30 分钟以上素材、她本人做一次声音验证、Creator 套餐。

脚本、素材和数据：`~/Documents/Hearth-Private/README.md`（不在仓库里）。

## 决策记录
- 保留 15 题健康画像的逻辑；Stitch 设计稿只套视觉（没用稿里的情景题和原型结果）。
- 字体 Literata + DM Sans。
- AI 走 Supabase Edge Function，客户端不放 key（开发降级待删，见 P0）。
- Ember：用用户的语言回复；只谈情绪和自我觉察，跑题就温和拉回；2–4 句；不透露自己是哪个 AI 模型；出现自杀念头时目前给 Befrienders Malaysia 03-7627 2929（按地区给热线见 P0 第 6 项）。
- 冥想音频用 m4a，原始 WAV 不进 git。
- App 里不用 emoji。
- 设计稿来源：Stitch 导出，在 `~/Downloads/stitch_extract/`。

## 审计记录
- 2026-12-28 Codex 只读审计（文档、后端数据、安全三条线交叉核对）：要求修改，7 项高风险、9 项中风险。已全部写进上面的 P0 / P1 / 待决定事项。
- 分歧：依赖落后的数量。Codex 对照本机 `bundledNativeModules.json` 得出 5 个；`expo install --check` 对照最新的 54.x 得出 8 个。两者都成立，已在实测状态表分别写明。
