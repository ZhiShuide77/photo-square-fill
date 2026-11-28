Original prompt: 帮我做一个“身体涂鸦”网页游戏：人体模型上直接绘画，先加载专业技能、看设计方向、先做大纲，不急写代码。

当前阶段：M1 已可运行；后续按用户反馈持续打磨自定义高模素体、拟真肌肤、笔触、转台视角、单文件离线版。

本轮已完成：
1. 默认载体已改为“拟真肌肤·女”；`index.html` 与 `src/main.js` 都不再默认加载木头人偶。所有本轮测试均使用拟真肌肤。
2. 手指按压验证通过：命中点 `soft=0.12`、`depth=0.00154`，连续笔画/跨指笔画/指侧竖笔画均无菱形暗块、骨头状深压痕、横环、交叉线或对侧穿透。
3. 修复了一个真实的新 bug：`applyDent()` 用实时法线判断按压方向，而 `computeVertexNormals()` 在少数退化三角上会留下 NaN；NaN 判据比较为 false 会把 NaN 写回顶点并逐帧扩散，造成手部黑洞。改为用稳定法线判断，并过滤非有限 dot/k，NaN 顶点归零。
4. 颈部向下笔画验证通过：断口没有串到胯部，也没有大面积涂色；同一笔 UV 笔宽比值约 1.29，笔宽稳定。断口到躯干的跨岛处仍会断笔，这是防穿透的保护行为。
5. 已重新打包 `body-doodle-standalone.html`（17.7 MB），file:// 打开验证通过：默认拟真肌肤·女、warm 肤色、手指按压 depth=0.00154、几何无 NaN、控制台无错误。

给下一位接手者的提示：
- 测试入口：本地 `http://127.0.0.1:4180/`，或双击 `body-doodle-standalone.html`。
- 详细手指/颈部验证脚本：`tools/verify_fingers.mjs`，截图在 `shots/verify/`。
- 若再次改按压逻辑，务必检查 `getDentStats()` 与顶点 `Number.isFinite`，不要只用截图判断。
- 如用户希望颈部断口到胸口连续成一条线，需要单独设计“跨 UV 岛但保持同侧表面”的桥接规则；当前刻意断笔以避免穿透。

已完成的历史决策（简表）：
- 使用现成 Grab3D/MakeHuman 高模素体，不自造模型；头部去掉并封平颈部断口。
- 六套烘焙皮肤：暖米/瓷白/蜜桃/小麦/橄榄/深棕；拟真肌肤含细节但不过度粗糙。
- 视角为转台模式（旋转模型），滚轮缩放、中键平移、焦点/方向预设。
- 笔宽按 UV 密度逐点自适应；跨 UV 岛用 UV 跳变 + 世界法线夹角断笔。
- 按压反馈只在拟真肌肤生效；手指/关节降低按压深度，并过滤背向法线。

## 多部位自定义：拆解结论（本轮，仅分析未改代码）

- 用户下一步目标：手指可活动、身体部位可活动、部位大小可调；本轮先拆解，不动实现。
- 现有 `nude.geo` 实测：38,630 顶点 / 73,256 三角；按顶点索引有 6 个连通片：
  1. 主体 15,621（躯干+颈+双臂+双腿，x ±0.462，y 0.092–1.453）
  2. 左手 6,829 / 右手 6,829（x ±0.399–0.513，y 0.970–1.108，z 0.166–0.332）
  3. 左脚 4,591 / 右脚 4,591（x ±0.181–0.279，y 0–0.107）
  4. 颈口封盖 169（y=1.453 平面，UV 独立在 0.84–0.94）
- 关键限制：这些连通片是 UV 岛切分，腕/踝处各 41 对、颈口 104 对坐标重合但顶点未焊接；单独变换会开裂，必须做缝边权重过渡或先焊接。
- 当前 `parts` 只有 1 个 mesh，`morph.js` 只有 4 个归一化 y 带滑块（身高/体格/肌肉/肩宽），没有骨骼，所以“可活动部位”当前为 0。
- 现有 y 带会误伤：无头模型原始 y 0–1.453，而 morph 内部重归一化到 1.72；体格带 0.88–1.16 与肌肉带中心 1.33 会覆盖到手腕高度，调体格会连带改变手/前臂。
- 下一步建议顺序：先做手/脚/颈口的独立变换与缝边过渡（拓扑已分开，风险最低），再做肩肘髋膝的 LBS 骨骼，最后做指骨与逐指尺寸；所有尺寸滑块从 y 带改为部位顶点组 + 轴向长度/周向粗细。

## 体型滑块“做得像样”的方案讨论（本轮）

- 用户明确指出当前 4 个滑块不合格；结论：不要继续在 `morph.js` 的 y 切带上打补丁。
- 正确分工应是：骨长/比例层（身高、腿长、臂长、肩宽）与软组织层（脂肪、肌肉、围度）解耦；局部层只改目标肌群/部位；最后用虚拟测量回环把“厘米数”对齐几何。
- 可借鉴 Anny（MakeHuman 原型 + 分段多线性插值，300+ 语义局部形变，Apache 2.0）与 ATLAS（骨架基与表面基解耦，76 个骨属性，稀疏非线性姿态修正）；不应把 PCA 分量直接当滑块。
- 工程路线：在当前 `nude.geo` 上标定解剖标记与围度截面 → 离线烘焙语义 morph targets（共享拓扑）→ 运行时按部位权重组合 → 联动规则（腿长脚落地、臂长手跟随、躯干长肩颈跟随）→ 虚拟测量校验。
- 验收指标：测量误差 <5%，单滑块非目标区域位移能量 <10%，无自交/塌陷，极端值仍是人体形态；左右对称。
- 本轮只做方案讨论，未改代码。

## Anny 路线对涂鸦效果的影响评估（本轮）

- 用户问换 Anny 后涂鸦能否真实。结论：机制上完全兼容 UV 绘画，真实感上限不坍塌，但不会自动变真实。
- Anny 默认 `anny` 拓扑：MakeHuman 衍生、三角面、13,718 顶点、固定 UV（`texture_coordinates` + `face_texture_coordinate_indices`）、163 骨 rig；代码 Apache 2.0，MakeHuman/MPFB2 资产 CC0。
- 涂鸦兼容性：UV 在体型/姿态变化下固定，笔迹会像纹身一样贴着皮肤变形；现有 `paint.js` 射线→UV→CanvasTexture 可复用，但需按 (顶点,UV) 拆缝，并重新计算 `uvScaleAt` / `vertexScales`。
- 几何精度：默认约 27k 三角，低于当前 73k；手指/轮廓需先做一次 Loop 细分到约 110k 面再导出，morph delta 同规则细分。
- 皮肤贴图：Anny 只给 UV 和身体部位分割图，不给写实皮肤贴图；需把 `bake_skin.py` 的 UV→3D 反查重建到 Anny UV，重烘 albedo/normal/rough；这是决定“真实”的关键，不是模型本身。
- 姿态/骨骼：163 骨含手指，是后续活动手指/身体的大优势；但 Python/PyTorch 不能直接在浏览器跑，必须离线导出顶点、UV、morph delta、骨骼权重，或预烘焙姿态目标。
- 仍要做：去头并封平颈口、去掉眼睛/舌头、按新 UV 分区避免封盖穿透；这些流程可复用 `prepare_body.py` 思路但要重做。
- 本轮只评估，未改代码。

## Anny 完整模型迁移（本轮完成）

- 用户决定迁移，且明确不要去头/封颈/去眼舌，回归完整模型。
- 已安装 Anny 0.6.2（本地 wheel 安装，warp-lang 未装，走 PyTorch LBS fallback）；新增 `tools/export_anny.py` 导出 `anny-f.geo`、`anny-m.geo`、`anny-*-skin.bin`、`anny-meta.json`。
- 新增 `tools/bake_skin_anny.py`，按 Anny UV 重烘六套皮肤；旧贴图备份为 `legacy-skin-*.png`。修正旧烘焙 UV→3D 编码范围截断 bug。
- 前端默认改为 `anny-f`，UI 只保留 Anny 男女；视角、体型预设、按压手指阈值按新坐标调整；`render_game_to_text` 正常。
- 验证：完整模型正面显示；头部/躯干/手指涂鸦成功；手指按压 soft=0.12、depth=0.00154、几何零 NaN；男女与六肤色切换、撤销/重做通过；控制台零错误。
- 单文件版重打包为 10.0 MB，`file://` 打开与技能客户端回归通过；截图 `shots/anny-*.png`。
- 下一步：把 Anny 的 648 个 blendshape / 骨骼权重接进前端，做真正的部位级尺寸与姿态控制。

## 合模线修复（本轮完成）

- 用户反馈背面正中竖线 + 手腕亮色斜线两类合模线，均为 UV 岛接缝问题。
- 根因1（几何）：同位置拆点顶点法线不一致（1197 对，平均 29.5°/最大 161°），且法线在 4 处重算。
  修复：新增 `src/normals.js` 的 `computeSmoothNormals()`（computeVertexNormals 后按位置焊接法线），
  接入 parseGeo / makeMorpher / applyDent / tick 全部 4 处。
- 根因2（贴图）：烘焙 `locate()` 边界失败返回 NaN → 3D 坐标 (-1,-1,-1) → 血色突变亮线。
  修复：`bake_skin_anny.py` 用 distance_transform_edt 填充空洞 + 对 3D 权重场高斯模糊 + 移除 albedo[~cov]=base 硬覆盖。
- 验证：法线最大夹角 161°→0.02°，贴图全图最大梯度 23.7→7，多视角截图合模线消失；
  单文件重打包 10.4 MB，涂鸦/按压/零报错回归通过。详见 `docs/设计大纲-v0.1.md` 第 28 节。
- 下一步仍是接入 Anny blendshape / 骨骼权重做部位级尺寸与姿态控制。

## 皮肤提亮 / 白中透红（本轮完成）

- 用户反馈阴影太重、皮肤暗淡无反光、偏黄褐；要求加一点自发光、更白且白中透红。
- `src/model.js`：材质新增 `emissive: 0xffd6cc / emissiveIntensity: 0.09`（微弱暖粉自发光补暗部），
  `envMapIntensity` 1.05→1.35、`clearcoat` 0.06→0.16、`clearcoatRoughness` 0.6→0.42 增加反光，
  `normalScale` 0.72→0.55 弱化颗粒感；六套肤色色卡同步提亮偏粉。
- `src/main.js`：曝光 0.94→1.0；半球光 0.16→0.34、主光 2.05→1.6、补光 0.22→0.42、轮廓光 1.7→1.25；
  阴影更柔、暗部不死黑，背景墙/地面仍保持暗调转台。
- `tools/bake_skin_anny.py`：六套 PRESETS 底色整体提亮、红通道略高（白中透红），
  sun 日晒黄化 0.1→0.07、加法 [18,8,-6]→[12,8,2]，避免提亮后重新染黄；合模线修复逻辑未改动。
- 验证：重烘贴图 + 重建单文件 10.2 MB；`file://` 直接打开零控制台错误；
  截图 `shots/skin-light-upper.png`、`shots/skin-light-full.png` 确认皮肤白中透红、暗部不死黑、有柔和反光。
- 二次微调（用户反馈发光再淡、红润更自然）：`emissive` 0xffd6cc→0xffe4dc、强度 0.09→0.045；
  PRESETS 底色收敛 R-G/B 差（如 warm 240,211,197→237,215,205），局部血色混合 0.12→0.14，
  红润交给关节/手/肩等 blush 区域而非整片均匀粉。重烘 + 重建单文件 10.3 MB，截图复核通过、零错误。
- 下一步仍是接入 Anny blendshape / 骨骼权重做部位级尺寸与姿态控制。

## 边缘推转涂鸦（本轮完成）

- 用户要求：笔涂到边缘时不再断笔停画，而是像推地球仪一样转模型，方向跟笔一致。
- 讨论确认：转模型本体（非镜头）、按笔方向自动选轴（横推绕竖轴 yaw、竖推绕横轴 pitch）、
  到达一定边缘范围才触发、松手或往回拉退出。
- `src/paint.js`：新增 `facingAt`（法线·视线，<0.34 判边缘带）、`isPushingOutward`、
  `pickTowardCenter`（鼠标滑出轮廓时小幅回退贴住皮肤）、推转状态机（anchor/dir/travel）；
  推转时用宽松跨岛判据并在命中点继续 `pushHit`，笔迹连续延伸；onUp/往回拉退出。
- `src/main.js`：新增 `tiltPivot`（绕身体中部 y=0.82 翻仰，避免以脚为轴倒立）；
  `onPushRotate` 把 dx/dy 转成 yaw/pitch（增益 0.005/0.004，pitch 限 ±0.85rad），
  立即同步矩阵保证命中连续；视角切换复位 pitch；调试接口暴露 push 状态。
- 验证：右推 yaw 0→0.735rad 笔迹 29 点 0 断笔；上推 pitch 0→-0.4rad 笔迹 26 点；
  松手复位、零控制台错误；截图 `shots/verify/push-stroke-front.png`、`edge-push-*.png`。

## 无限画布滚动 + 落笔拉近（本轮完成）

- 用户反馈方向反了、边缘推转笔迹卡在边缘打转没有意义；改为"无限画布"：全程滚动、笔尖跟随鼠标。
- 根因：旧实现把笔尖锁在锚点、用 `pickTowardCenter` 贴住边缘 → 笔迹原地打转；
  且皮肤与笔同向滚会抵消笔的位移。修正为皮肤朝笔的反方向滚（传 `-dx/-dy`）。
- `src/paint.js`：`onMove` 重写为全程滚动 —— 每步先 `onPushRotate(-dx/steps,-dy/steps)` 再拾取画点，
  移除边缘触发/锚点锁定/回退；滚动时用宽松跨岛判据避免误断笔。新增 `cancel()` 供双指切换清理。
- `src/main.js`：`onPushRotate` 增益 0.005/0.004→0.0038/0.0032（旋转更跟手不过冲）；
  落笔 `zoomInForPaint()` 把 distGoal×0.68 拉近、松手 `restorePaintZoom()` 还原；
  调试接口新增 `push.zoomed` / `distGoal`。
- 验证（`tools/verify_infinite_canvas.mjs`）：往左画 yaw +0.304（皮肤向右滚）、往右画 -0.304、
  往上画 pitch +0.192；落笔 1.52→1.03、松手还原 1.52；笔迹 49 点 0 断笔、UV 跨度 0.124，
  截图 `shots/verify/canvas-left.png` 显示连续长线；零控制台错误。单文件重建 10.3 MB。

## 边缘定义澄清 + 绕笔尖枢轴（本轮完成）

- 用户指出当务之急是确定"边缘"的定义。澄清四种：①屏幕投影轮廓（旧 `EDGE_FACING` 用它，随视角变不可靠）
  ②UV 岛接缝 ③部件交界 ④射线落空。用户选择"边缘 = 笔迹断开的地方"（②③）。
- 诊断（`tools/diag_breaks.mjs`，关掉滚动纯测断笔）：全身横扫多行，断笔 cross 点集中在
  UV 岛交界（法线夹角 98°~146°，如 y510~y735）；横扫上半身 0 断笔。结论：断笔根因是 UV 岛接缝，不是射线落空。
- 用户进一步指出核心症结：旋转/缩放都以固定原点为中心（旋转绕脚底、缩放绕相机焦点），
  笔尖被甩走；要求改为绕"当前笔尖"的相对值。
- `src/main.js`：新增 `spinPivot`（T(P)·R·T(-P) 累积），`onPushRotate(dx,dy,pivot)` 绕笔尖世界点旋转；
  `applyView` 复位 spin；落笔 `zoomInForPaint(anchor)` 以笔尖为屏幕锚点
  （target'=P+k·(target−P)，dist'=k·dist），修复了 copy 后差值恒为 0 的 bug；
  `onStrokeStart(part,anchor)` 传出落笔点；调试 push 暴露 spinYaw/spinPitch/pivot。
- `src/paint.js`：每步以 `lastWorld`（上一步真实命中点）为枢轴传给旋转；`onStrokeStart` 传 `hit.point`。
- 验证（`tools/verify_pivot.mjs`）：落笔拉近锚点屏幕漂移 **0px**（549,374 不动），
  旋转枢轴世界点屏幕漂移 **0px**，yaw 0.091、笔迹 35 点 0 断笔 1 段，松手还原 1.52，零错误；
  截图 `shots/verify/pivot-left.png`。单文件重建 10.3 MB。
- 待办：①④类边缘（轮廓、射线落空）暂不触发旋转；②③ UV 岛断笔尚未连接（当前仍断笔），
  待用户确认是否需要跨岛连笔。下一步仍是接入 Anny blendshape / 骨骼权重做部位级尺寸与姿态控制。

## 相机轨道重构：视角动、笔尖不动、模型不转（2026-11-28）
- 用户明确澄清：「视角」= 相机（看模型的画面），不是模型本身。之前 `group.rotation.y = cam.yaw`
  与 `spinPivot` 转的都是模型本体 —— 这是反复出问题的根源，必须改成转相机。
- `src/main.js`：删除 spinPivot / tiltPivot / modelPitch 全部转模型逻辑，`group` 直接进 scene 且
  `rotation.y` 恒 0；相机改为真正的球坐标轨道 `applyCameraOrbit()`
  （position = target + sin(yaw)·dist 等，lookAt(target)），`onPushRotate(dx,dy)` 直接改 cam.yaw/pitch
  并即时应用；`updateCamera` 每帧据此摆机位；`applyView` 靠 setYaw 切机位无需额外复位。
- `src/paint.js`：落笔 `onDown` 锁定屏幕锚点 `push.anchor` 并激活 push；`onMove` 笔尖不再追鼠标，
  只把鼠标位移转成相机旋转，笔尖始终在锚点处拾取（`pickTowardCenter` 兜底贴边）。
- 验证（`tools/verify_camera_orbit.mjs`）：模型 rotation.y 全程 0，相机 yaw 0→0.57、position 变化，
  笔尖锚点 (485,397) 位移 0px，笔迹 37 点 0 断笔；大幅推转 yaw 0→1.596rad 时 121 点 0 断笔、
  锚点仍固定、模型仍不转，零控制台错误。截图 `shots/verify/camera-orbit-left.png`。单文件重建 10.3 MB。
- 方向修正 + 遮挡不跳（用户反馈"左右反了""手臂遮挡时瞬间跳到手臂"）：
  - `src/paint.js` onMove `onPushRotate` 传 `dx` 而非 `-dx`：往左推 yaw 减小、笔尖在皮肤上向左走。
  - 新增 `pickContinuous(ev, maxWorldStep=0.05)`：闭合人体一条射线多处命中，旧 `pick()` 取
    `hits[0]`（离相机最近），手臂转到射线前时最近命中从躯干切成手臂 → 笔迹瞬移。
    新方法在全部命中里选与上一笔世界点最近者（沿表面连续），超阈值则断笔而非跨部位跳走。
    onMove 推转拾取改用 `pickContinuous`，去掉 `pickTowardCenter` 兜底。
  - 验证 `tools/verify_direction_occlusion.mjs`：往左 yaw -1.216、世界 x -0.1204，往右 +1.216/+0.1142，
    方向对称；两向 maxDW < 0.009、0 跳变、笔迹 81 点 0 断笔，零错误。
  - 对比诊断 `tools/diag_pick_multi.mjs`：转一圈旧 pick 有 4 处跳变（最大 0.326m），
    新 pickContinuous 0 跳变（最大 0.006m）。单文件重建 10.3 MB。
- 空白拖拽转台方向（用户反馈涂鸦方向对了但空白拖动反了）：
  `src/main.js` 空白 rotate 分支 `cam.yawGoal += dx*0.0092` 改为 `-=`（yaw 增大会让相机右绕、
  画面模型左转，故取 -dx）。验证 `tools/verify_drag_direction.mjs`：往右拖正面点屏幕 x +45.8px、
  往左 -45.8px，方向对称，零错误。
- 回退整套涂鸦旋转（用户："退回到这个版本之前"，指边缘旋转那条路线全部撤回）：
  - 撤销：边缘推转 / 无限画布滚动 / 绕笔尖转模型 / 转相机轨道 / 连续拾取 pickContinuous
    / 上下无限 pitch / 方向修正等全部涂鸦期旋转逻辑。
  - `src/paint.js`：onMove 恢复为沿鼠标轨迹 `pick()` 拾取绘制、划出身体断笔，不再调用
    `onPushRotate`、不再锁固定锚点；pushHit 去掉 pushing 宽松分支恢复统一跨岛判据；
    onDown 去掉 push.anchor/active 设置。（`pickContinuous`/`beginPush` 等成死代码但无害）
  - `src/main.js`：删除 `painter.onPushRotate/onPushStart/onPushEnd` 与 CAM_*_GAIN/pushState，
    保留 `applyCameraOrbit` 供空白拖拽转台；调试接口 push 只留 zoomed/distGoal。
  - 保留：落笔拉近 / 松手还原（用户明确要保留）。并修了一处——拉近改为瞬间到位
    （`cam.dist=cam.distGoal`、`cam.target.copy(targetGoal)`），否则整笔过程中相机还在插值，
    笔尖跟随鼠标拾取时 UV 跳变、笔迹碎裂；松手还原仍走平滑插值。
  - 回退前备份到 `_rollback_backup_20261128/`（main.js、paint.js、standalone），可恢复。
  - 验证 `tools/verify_rollback.mjs`：相机 yaw/pitch 全程不变、模型 rotY=0；胸口横拖 31 点
    UV 跨度 0.043（笔迹跟随）；落笔 1.52→1.034、松手回 1.52；划出身体有断笔；空白拖拽 +87px；
    零控制台错误。截图 `shots/verify/rollback-paint-zoom.png`、`rollback-restored.png`。单文件 10.3 MB。
- 固定笔宽（用户反馈"相机越远线条越粗、越近越细，不是固定值"）：
  - 根因：`onDown` 里 `worldW = brush.px * worldPerPixel(hit.distance)`，笔宽按落笔时相机
    到皮肤的距离算，远景命中点远 → worldW 大 → 皮肤上实际画出的线更粗。
  - `src/paint.js` 新增 `worldBrushWidth()`：用固定参考距离 1.35 标定，`worldW = px × wpp(1.35)`，
    与相机距离无关；`onDown` 的 worldW 改用它。`worldPerPixel` 保留给光标用。
  - `src/main.js` 光标圈半径改为 `worldBrushWidth()/wpp(当前距离)`（真实物理笔宽的屏幕投影，
    远小近大，保留 3.6px 最小可见）；按压半径也改用 `worldBrushWidth()*1.4`。UI 层 DOM 光标仍按 px 固定。
  - 验证 `tools/verify_fixed_brush.mjs`：相机距离 0.9/1.5/3.5 时 worldW 全为 0.00732116；
    头部/上身/全身三视角真实落笔 stroke.width 完全相同（spread=0），各 21 点，零错误。单文件 10.3 MB。
- 满屏斜向黑白条纹（用户截图反馈）：
  - 根因：窗口/面板尺寸变化时有一帧 `gl.clientHeight` 只有 2px，`worldPerPixel()` 用它算，
    0.003 → 1.0，3D 光标平面被缩到 15~25 世界单位；恢复正常尺寸后 scale 不重算，残留成满屏条纹。
    本质是「圆环光标纹理（白圈+黑圈）被放大」，不是模型/贴图撕裂。
  - `src/paint.js` 加 `noteViewport(h)`（只接受 ≥80px 的高度）与高度缓存；`worldPerPixel()` 用
    实时正常值 → 缓存 → 80px 兜底。`src/main.js` 的 `resize()` 调用 noteViewport 后隐藏光标，
    下次 pointermove 重算；ring/cross/dot/halo 缩放全部加上限。
  - 验证 `tools/verify_cursor_resize.mjs`：模拟 2px 高度再恢复，wpp/笔宽稳定、scale ≤0.16；
    `verify_fixed_brush.mjs`、`verify_rollback.mjs` 仍全通过，零控制台错误。单文件重打包 10.5 MB。
  - 后续用户截图（绘画放大时出现大黑圈）暴露真正根因：单位错配。`worldBrushWidth()/wpp`
    是屏幕像素值，却被直接当作 PlaneGeometry 的世界尺寸传给光标平面；放大时 wpp 变小，
    像素数暴涨 → 圆环被撑大。上一版的“加上限”只是把满屏条纹压成大圆环，未治本。
  - 治本：`updateBrushCursor` 改为世界直径 `ringD = clamp(max(worldBrushWidth(), 18*wpp), 0, 0.06)`，
    平面 scale 用 ringD；光标贴皮偏移改为固定 0.0015，并用「相机到光标实际位置」的距离算 wpp。
    `wheel` 事件在 `painter.stroke || paintZoom` 时直接 return，绘画中滚轮不再动相机。
  - 验证 `tools/verify_cursor_zoom.mjs`：全身/上身两档环投影分别 17.6px / 16.6px，
    绘画中滚轮 distGoal 保持 1.0336 不变、笔迹正常提交；四项旧回归全通过，零错误。
- 落笔拉近改回平滑动画（用户："速度太快，容易吓到人，来个动画"）：
  - 双相机方案：新增 `pickCamera`，`painter.camera` 指向它。落笔瞬间 `setPickCamera()` 把拾取相机
    锁到最终拉近状态；渲染相机 `camera` 用 420ms ease-out 缓动过去。整笔期间拾取相机完全不动，
    UV 不跳、笔迹不碎；松手同样 420ms 平滑还原。
  - `updateCamera(now)` 在 paintZoom 的 in/out 阶段走时间缓动，其余视角/平移仍用原插值；
    `applyCameraOrbit()` 只在非 in 阶段同步 pickCamera。
  - `paint.js` 把 `onStrokeStart` 提到 stroke 创建之前，保证第一笔就用锁定后的拾取相机。
  - 验证 `tools/verify_paint_zoom_anim.mjs`：渲染距离 1.52→1.4221→1.1063→1.0336 渐进，
    拾取相机四个采样点完全一致；笔迹 25 点、UV 跨度 0.0354，松手回 1.52；五项回归全通过。
- 自定义体型：新增胸部 / 臀部两组滑块（用户："把胸部变大，把臀部变大"）：
  - 诊断模型坐标：胸部 yn≈1.235、x≈±0.075、前侧 z≈0.136；臀部 yn≈0.885、x≈±0.05、后侧 z≈-0.084。
  - `src/morph.js` 加 `gauss()`，用左右两个局部高斯包只推目标皮肤：胸部沿 +Z 最多 0.078 世界单位，
    臀部沿 −Z 最多 0.082，附带微小 ±X 扩散；手指/手臂/头/脚用 y、x、z 三重衰减排除。
  - 修正一次量纲错误：滑块 100 对应 `shape.bust=1`，初版又 `/100` 导致几乎无效；直接用归一化值。
  - `index.html` 加 `shapeBust/shapeHip` 滑块（-60~100）；`main.js` 的 shape/SHAPE_IDS/BODY_PRESETS/
    shapeInputs/恢复标准体型同步扩展，`render_game_to_text` 输出 shape 便于测试。
  - 验证 `tools/verify_body_shape.mjs`：+100 时胸部平均前移 0.0555（峰值 0.0779）、
    臀部平均后移 0.0542（峰值 0.0807），头/脚位移 0，法线无 NaN；-60 反向缩小也生效；
    UI 标签与状态同步；五项旧回归全通过。截图 `shots/verify/body-shape-bust-hip.png`。
- 用户否定手调胸臀（截图出现裂口）："与其自己调，不如找一具被验证过的完美素体。身材贼棒。找到它"：
  - 选定 **Blender Studio Human Base Meshes v1.4.1 · Body Female/Male Realistic**（CC0，专业雕刻真人比例），
    使用 Castcut 的网页优化版 GLB（约 16k 顶点、去生殖器平坦化、19 骨骼，身体+眼睛两个 primitive）。
    来源：https://www.blender.org/download/demo-files/#assets 与
    https://github.com/doodersrage/castcut/blob/main/public/pose-3d/LICENSE.md
  - Castcut 的 GLB 没有 UV，新增 `tools/blender_base_to_geo.py` 用 xatlas 自动展开；身体+眼睛合并时
    索引偏移必须用累计顶点数（初版误用列表长度，导致左臂被撕成大片尖刺）；保留原始顶点/索引，
    只把 UV 反查回原顶点，避免 xatlas 重排造成索引错位。
  - `tools/bake_skin_blender.py` 把六套拟真皮肤重烘到新 UV，输出 `bskin-*`；去掉依赖 Anny 固定 UV 的指甲逻辑。
  - `model.js` BODIES 默认换成 `blender-f/m`（旧 Anny 仍可切换，贴图按 bskin/skin 前缀区分）；
    `main.js` 默认/预设同步；`index.html` 载体按钮改名；移除胸/臀滑块及 `morph.js` 对应形变；
    按压凹陷改为对所有模型生效，不再限于 Anny。
  - `build_standalone.py` 打包新 geo 与 bskin 贴图，单文件 15.4 MB。
  - 验证 `tools/verify_blender_base.mjs`：15913 顶点/31814 三角、UV 完整，胸口落笔宽 0.00732116，
    男女切换正常，零错误；固定笔宽/回退/缩窗/光标/拉近动画五项旧回归全通过。
    截图 `shots/verify/blender-f-front.png`、`blender-f-side.png`、`blender-f-stroke.png`。
- 修复「皮肤上出现地图状粉色斑块 + 浅色锯齿河」：
  - 根因是 UV 缝扩边（bleed）对新写实基底完全失效：
    `buildMask()` 把 31814 个三角形塞进一条 Canvas path，Chrome 静默丢弃，
    蒙版覆盖率 0%；且 `mask` 因 `baseImage` 存在被整个跳过。
  - `src/paint.js`：`buildMask()` 改为每 3000 三角形分批 fill，覆盖率 0→0.903；
    单 part 一律建蒙版（不再因底图跳过）；每个 part 新增 `p.base` 为 pristine 底图副本，
    `bleed()` 改为与底图逐像素比较判断笔迹（原来拿单色 skinRGB 比，彩色贴图上失效）；
    `setBase()` 同步刷新底图副本。
  - 橡皮擦 pattern 错位：原来用 1024 底图 + `setTransform` 放大 2 倍到 2048 画布，
    采样坐标错位导致擦除区呈地图状；改为直接对 1:1 的 `p.base` 建 pattern，无 transform。
  - 验证 `tools/verify_seam_fix.mjs`：蒙版覆盖率 0.903、底图副本存在、零错误；
    六项既有回归全通过。单文件 15.4 MB。
- 修复背部涂鸦错乱线条（用户第二次截图，真正根因）：
  - `tools/blender_base_to_geo.py` 旧版只给每个原始顶点存一个 UV；xatlas 在 UV 岛边界会
    把同一 3D 点拆成多个顶点，旧做法导致跨岛三角形三个顶点 UV 落在图集不同角落，
    UV 边长最大 1.34（整个图集宽），6,684 个三角形（21%）被拉伸 → 涂鸦时被画到无关部位，
    呈现地图状粉色斑块 + 浅色锯齿河。
  - 改为使用 xatlas 返回的分裂顶点输出：`out_pos=verts[vmapping]`、`out_uv=atlas_uv`、
    `out_idx=atlas_idx` 三者配套；UV 边长最大 1.34→0.0639（男模 0.0532）。
    顶点数 15913→20111（女），重烘六套皮肤并重新打包。
  - `src/paint.js`：断笔判据的 `normalJump` 原来用 `hit.face.normal`（平面法线，16k 面模型上
    相邻面夹角常 30°+），误判连续皮肤为跨部位 → 虚线。新增 `normalAt()` 用 Three.js r170
    的 `hit.normal`（顶点法线插值），断笔数从 56 采样里的 10 次降到 2 次，笔迹连续。
  - 重新烘焙后蒙版覆盖率 0.436（图集利用率 52.6%，正常），验证脚本阈值同步更新。
  - 验证：全部 7 项回归通过（写实基底、固定笔宽、回退、缩窗、光标缩放、拉近动画、接缝），
    背部大面积涂鸦复现确认地图状斑块消失，零控制台错误。单文件 16.0 MB。
- 新增「捏」工具（捏捏乐）：`index.html` 工具栏加 `data-tool="pinch"`；
  `src/main.js` 新增 `pinch` 状态机（idle/hold/settle）：按下命中皮肤记锚点+局部法线，
  拖动按屏幕像素×worldPerPixel 换算拉伸量（上限 0.075），沿锚点法线用
  `(1-d²/r²)² × smoothstep(dot)` 平滑拉起一块皮肤；松手一律弹性回弹，
  拉得极短（<0.012）用更大回弹系数几乎瞬间归位。与笔尖压痕共用稳定基态、互不污染；
  与两指缩放的 `dragMode='pinch'` 区分改用 `'squish'`；切换工具/体型/体型滑块时复位。
  验证 `tools/verify_pinch.mjs`：拉伸顶点最大位移 0.0796、221 顶点被带动、松手归零、
  不产生笔迹/相机转动/拉近，短拉瞬回；八项回归全通过，零错误。单文件 16.0 MB。
- 下一步：若还要做部位级控制，应在现成写实基底上接 blendshape/骨骼权重，而不是再用高斯场推胸臀。

## 真实感诊断与 P0 修复（本轮完成）
- 用户反馈"很假但说不出原因"。用渲染/美术视角诊断 + 现场截图，结论：不是模型精度问题，
  而是恐怖谷——缺"活人信号"。四类根因：①生命信号缺失（无眉/睫/毛发、空洞眼窝）；
  ②材质像蜡像塑料（无次表面散射、均匀无瑕、clearcoat 清漆高光）；
  ③灯光太平均（半球/补光过高、主光偏弱、明暗交界线消失）；④人台感（五官模糊、姿态僵直）。
- P0 修复（低风险、已验证）：
  - `src/model.js`：去掉 `emissive`（0xffe4dc/0.045→黑/0，自发光抹平明暗是蜡像感主因）；
    去掉 `clearcoat` 0.16→0（塑料清漆高光），改 `specularIntensity` 0.5；
    `normalScale` 0.55→0.62；`envMapIntensity` 1.35→0.9。
  - 新增廉价 SSS：用 `onBeforeCompile` 注入背光透光 shader——
    `back=pow(dot(viewDir,-lightDir),3.2) × thin=(1-|dot(N,V)|) × strength 0.55`，
    乘 diffuseColor 让透红跟随肤色；uniform 与主光方向绑定，`customProgramCacheKey='skin-sss-v1'`。
    只在背光薄边缘透暗红，正面不出现均匀 pink。
  - `src/main.js` 灯光：半球 0.34→0.20、主光 1.6→2.35、补光 0.42→0.22、轮廓光 1.25→0.9，
    恢复明暗交界线和体积感。
- 效果：正面锁骨/胸腹体积感明显恢复、不再是平涂蜡像；侧面/背面无异常红块、色带或瑕疵。
- 验证 `tools/verify_realism.mjs`：emissive=000000、clearcoat=0、SSS 注入存在、shader 编译无诊断错误、
  控制台零错误；回归三项（写实基底/捏捏/接缝）全通过。单文件重打包 15.6 MB。
- 源文件备份：`src/model.js.bak-realistic`、`src/main.js.bak-realistic`（改动前）。
- 待办（P1，未做，需用户决定）：加眉毛/眼球/睫毛等生命信号是消除恐怖谷最狠的一刀；
  但涉及几何/贴图改动，风险高于 P0，故本轮不擅自做。
