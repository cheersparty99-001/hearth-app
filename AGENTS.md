# Hearth — 开发说明（本项目规矩的唯一来源）

> 全局规矩在 `~/.codex/AGENTS.md`（Edwin 的 AI 工作守则：全中文沟通、8G 记忆体、敏感资料、交叉审计）。本档只写本项目。
> **当前状态、待办、决策记录：`docs/HANDOVER.md`**。接手先读那份。

## 项目是什么
Hearth：英文心理健康 / 自我觉察 App（iOS + Android），森林炉火主题。
用户流程：做 15 题健康画像 → 看画像结果 → 跟 AI 陪伴者 Ember 聊天 → 听冥想音频。
下一阶段：用合作催眠师（已授权）的克隆声音，批量生产约 20 分钟的英文催眠音频。

## 技术栈（注意版本）
- **Expo SDK 58**（expo 58.1.x）+ React Native 0.88.2 + TypeScript strict。
  本分支使用 https://docs.expo.dev/versions/v58.0.0/ 的文档。
- **Expo Router 58.1.x**：`app/` 是 Expo Router 的文件路由，**不是 Next.js**。不要加 `"use client"`，不要套 Next.js 的规矩。
- 样式只用 `StyleSheet`（不用 Tailwind / NativeWind）。
- 后端：Supabase（Auth + Postgres + RLS + Edge Function），项目 ref `kckynijiimoztaotkybk`。
- AI：Anthropic Claude，经 Supabase Edge Function `ember-chat` 代理（key 在服务端），模型 `claude-sonnet-4-6`。
- 音频：`expo-audio`（播放、后台播放、锁屏控制）；播放器进度环使用 React Native 的 `Animated` 原生驱动。
- 字体：Literata（标题）+ DM Sans（正文），在 `app/_layout.tsx` 加载，字体名形如 `Literata_700Bold`、`DMSans_400Regular`。

## 目录
| 路径 | 作用 |
|---|---|
| `app/_layout.tsx` | 根布局：字体、AuthProvider、AuthGate（未登录不能进 tabs） |
| `app/index.tsx` | 欢迎页（确认已有登录会话后直接进入首页） |
| `app/onboarding.tsx` | 3 页引导 + 注册/登录（邮箱、忘记密码、Apple〔仅 iOS〕/ Google） |
| `app/privacy.tsx`、`app/terms.tsx` | App 内隐私政策 / 服务条款（草稿，联系邮箱和日期是占位） |
| `app/(tabs)/_layout.tsx` | 6 个 tab：Home / Journey(`crossroads`) / Insights(`insight`) / Ember(`chat`) / Meditate(`meditation`) / Profile |
| `app/(tabs)/home.tsx` | 问候、画像进度（读 `crossroads_answers`）、每日一句、入口卡 |
| `app/(tabs)/crossroads.tsx` | 15 题健康画像：本地算分（`DIMENSION_MAP`）→ 写 `crossroads_answers` + `insights` → 跳结果页 |
| `app/(tabs)/insight.tsx` | 画像结果：原型圆图、四维分数条、strengths、growth、引用 |
| `app/(tabs)/chat.tsx` | Ember 聊天：流式输出、危机免责、注入画像与长期记忆、每 4 轮提炼一次记忆 |
| `app/(tabs)/meditation.tsx` | 21 首音频列表 + 全屏播放器（圆环进度、±10 秒、上下首、自动下一首、睡眠定时）+ 迷你播放器 |
| `lib/meditationPlayback.ts` | 播放器生命周期、锁屏控件、切换曲目与睡眠定时 |
| `lib/motion.ts` | 统一监听系统减弱动态效果设置，提供页面共享的偏好和进度动画 |
| `app/(tabs)/profile.tsx` | 改名字、统计卡跳转、设置项 |
| `constants/questions.ts` | 15 题、`DIMENSION_MAP`（a/b/c/d → stress/anxiety/depression/sleep）、`PROFILES`、每日一句 |
| `constants/colors.ts` | 颜色（新代码从这里取；旧页面还有不少硬编码色值） |
| `context/AuthContext.tsx` | 登录 / 注册 / 重置密码 / OAuth |
| `lib/supabase.ts` | Supabase client（session 存 SecureStore） |
| `lib/claude.ts` | 调 Edge Function：`chatWithEmberStream`（`expo/fetch` 流式）、`updateMemory`、`generateInsight` |
| `lib/config.ts` | Supabase 公开客户端配置（gitignore，不进 git）；`lib/config.example.ts` 是模板 |
| `supabase/00_schema.sql` | 主表（不含 `user_memory`）+ RLS + 注册自动建 profile。用 `if not exists`，**旧表不会补新字段**，所以旧环境还要跑 01 |
| `supabase/01_insights_scores.sql` | 给旧的 `insights` 表补分数字段（新环境跑 00 就有，可跳过） |
| `supabase/02_user_memory.sql` | Ember 长期记忆表（已套用，见 HANDOVER） |
| `supabase/03_ember_quota.sql` | 每账号额度，部署聊天函数前先套用 |
| `supabase/04_save_journey.sql` | 问卷与画像同一事务，提交编号防重 |
| `supabase/functions/delete-account/index.ts` | 验证登录和确认账号，删除认证用户及关联记录 |
| `app/reset-password.tsx` | 同设备邮件重置，后台放行 `hearth://reset-password` |
| `supabase/functions/ember-chat/index.ts` | Edge Function（Deno）：`chat` 流式 / `insight` / `memory` |
| `assets/audio/*.m4a` | 21 首冥想音频（AAC 64k 单声道，约 3MB 一首；原始 WAV 不进 git） |

## 数据
- 表：`profiles`、`crossroads_answers`、`insights`（含 `stress/anxiety/depression/sleep_score`）、`chat_messages`、`user_memory`。全部开 RLS，用户只能读写自己的行。
- 改表：新写一个编号 SQL 放 `supabase/`。**套到线上之前，把整份 SQL 给 Edwin 看，他明说同意才跑。**
- 查询和写入都要处理错误，不要用 `?? 0` / `?? []` 把失败吞掉，也不要「发出去就不管」（曾因表名写错，界面一直显示 0 却没有报错）。现有代码里还有几处这样的写法，见 HANDOVER P0。

## Ember（AI）
- 提示词和 Anthropic 密钥只放服务端。客户端所有请求都要带登录凭证，不允许失败时直连。
- 新环境先经 Edwin 批准套用 `supabase/03_ember_quota.sql`，再经批准部署 `ember-chat`。缺少额度函数时请求会返回 503。
- 登录验证和输入限制见 `supabase/functions/ember-chat/guard.ts`。三种操作共享每账号最近 60 秒 10 次、协调世界时每天 100 次的额度。线上进度见交接档。
- 模型 ID 会退役（2026-11 曾因旧 ID 返回 404）。遇到 `not_found_error` 先查模型 ID。
- 免费版 Supabase 闲置会暂停，暂停后函数和数据库都连不上。

## 规矩
- App 里**不用 emoji**（界面和代码注释都不用）。图标用 `@expo/vector-icons`。
- 界面文案用英文。
- 页面切换用原生导航动画，进度和问卷过渡用 React Native 的 `Animated` 原生驱动。通过 `useReducedMotion()` 遵循系统设置，减弱动态效果开启时直接显示最终状态。避免 `react-native-reanimated` 的 `entering` / `exiting` 动画（Expo Go 下曾崩溃，babel 插件已拿掉）。
- 新代码的颜色从 `constants/colors.ts` 取；字体用 `Literata_*` / `DMSans_*`。
- 每件事做完：类型检查 → 提交 → 推送。提交格式 `feat: …` / `fix: …` / `chore: …`。

## 验证
全新检出先按 `.env.example` 在项目根目录的 `.env` 填项目网址和公开客户端凭证，再用 Node 24 执行 `npm run prepare:config`。此命令用 `--env-file-if-exists=.env` 加载本机变量，已有环境变量优先。脚本只复制模板，已有本机配置会保留。

云端构建在安装依赖前自动生成配置。按构建环境设置 `EXPO_PUBLIC_SUPABASE_URL` 和 `EXPO_PUBLIC_SUPABASE_ANON_KEY`，只用公开的 anon 或 publishable 凭证。构建归档排除 `lib/config.ts`，不上传本机配置。

- `preview` 保留苹果模拟器设置。`device` 使用预览环境，安卓生成可侧载安装包，苹果生成已注册设备的内部测试包。苹果云端真机签名需要开发者会员。普通苹果账号可用完整 Xcode 在本机签名。

用 Node 24 跑 `node --test --test-concurrency=2 tests/*.test.mjs`。另外做两步：
1. `NODE_OPTIONS=--max-old-space-size=3072 npx tsc --noEmit`，**看退出码**（记忆体不足崩掉时，错误行数一样是 0）。
2. 起开发服务器，在真机 Expo Go 上看。

- 开发服务器：`npx expo start --clear --port 8082`。8081 常被 Edwin 的另一个项目（LK）占用。手机连不上就加 `--tunnel`。用完关掉。
- **Expo Go 里看不到的东西**：后台播放、自定义启动图、bundle id 等原生配置，要用独立安装包验证。

## 踩过的坑
- `node_modules` 会整个消失 → `npm ci --cache <临时目录>`（`~/.npm` 里有 root 拥有的文件，直接装会报 EACCES）。
- `npx expo install` 不接受 `--cache`，改用环境变量：`npm_config_cache=<临时目录> npx expo install …`。
- Supabase 项目暂停的症状：域名查不到（NXDOMAIN）、App 里 "Network request failed"。到 Supabase 控制台点恢复（Restore）。
- brew 升级其他包后 ffmpeg 可能坏掉（x265 库链接断）→ `brew reinstall ffmpeg`。
- ElevenLabs 克隆出来的声音会带着参考录音的底噪，后期检测停顿要先降噪，阈值按底噪自动算。

## 安全
- **不打印任何 key**：不要 `cat .env`、不要 `cat lib/config.ts`、不要打印 git remote URL（里面嵌着 GitHub token，待 Edwin 更换）。
- 催眠师的录音是第三方个人数据：只放 `~/Documents/Hearth-Private/`，不进 git，不读进对话，只上传给已授权的 TTS 平台（ElevenLabs、Fish Audio）。

## 声音克隆（下一阶段）
研发脚本和素材在 `~/Documents/Hearth-Private/`（不在仓库里），说明见那里的 `README.md`。现状和待决策见 `docs/HANDOVER.md`。
