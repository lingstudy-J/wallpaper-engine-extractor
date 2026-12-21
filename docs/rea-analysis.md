# 用 REA 反编译 Wallpaper Engine 的解析与组装逻辑

本文记录用 [REA](https://github.com/morluto/rea)（`rea` 6.7.0）+ Ghidra 12.1.4 对 Wallpaper Engine 2.9.74 的 `wallpaper64.exe` 做静态分析的过程与结论，以及这些结论如何验证、修正本项目的实现。

## 1. 环境：让 REA 接受本机 Ghidra

`rea doctor` 最初报：

```
ghidra-version  ok: false  classification: config_drift
detail: 12.2; accepted releases are 12.1.x (verified build 12.1.4)
```

REA 6.7.0 只接受 Ghidra 12.1.x。本机 `$HOME\tools\ghidra\` 下已有完整的 `ghidra_12.1.4_PUBLIC`，因此只需把用户级环境变量 `GHIDRA_INSTALL_DIR` 从 12.2 指向 12.1.4：

```powershell
[Environment]::SetEnvironmentVariable('GHIDRA_INSTALL_DIR', "$HOME\tools\ghidra\ghidra_12.1.4_PUBLIC", 'User')
```

之后 `rea doctor` 中 Ghidra provider 变为 `available: true, providerVersion: 12.1.4`。

`wallpaper64.exe` 有 6.8 MB，REA 每次调用都会用临时工程重新导入并完整分析（约 8 分钟，9666 个函数 / 6206 个字符串），默认 330 秒的启动超时不够用，需要：

```bash
export REA_GHIDRA_STARTUP_TIMEOUT_MS=1800000
```

## 2. 分析过程

```bash
EXE="D:/Steam/steamapps/common/wallpaper_engine/wallpaper64.exe"
SNAP=".../we-rea/snap/we64.json"

# 总览：PE x86_64，image base 0x140000000，9666 procedures，6206 strings
rea analyze "$EXE" --snapshot "$SNAP" --provider ghidra --format json

# 按字符串字面量追踪：字符串 → 交叉引用 → 所在函数
rea trace "$EXE" "PKGV"       --snapshot "$SNAP" --provider ghidra --format json
rea trace "$EXE" "MDLV"       --snapshot "$SNAP" --provider ghidra --format json
rea trace "$EXE" "pointsize"  --snapshot "$SNAP" --provider ghidra --format json
rea trace "$EXE" "solidlayer" --snapshot "$SNAP" --provider ghidra --format json

# 反编译目标函数（Ghidra 伪代码）
rea decompile "$EXE" 0x140327480 --snapshot "$SNAP" --provider ghidra --format json
rea decompile "$EXE" 0x1402b8c40 --snapshot "$SNAP" --provider ghidra --format json
rea decompile "$EXE" 0x14028a8c0 --snapshot "$SNAP" --provider ghidra --format json
rea decompile "$EXE" 0x1402619a0 --snapshot "$SNAP" --provider ghidra --format json
```

| 目标 | 字符串（VA） | 所在函数 | 结论 |
| --- | --- | --- | --- |
| `scene.pkg` 包解析 | `PKGV0025` @ `0x1405e49d0` | `FUN_140327480`（`0x140327480`–`0x140327be8`，1897 B） | PKGV 容器格式 |
| `.mdl` 骨骼网格加载 | `MDLV0026` @ `0x1405e3978` | `FUN_1402b8c40`（25 KB）、`FUN_14032c680`（2165 B） | MDLV 头与顶点属性表 |
| 文本对象属性 | `pointsize` @ `0x1405dfa78` | `FUN_14028a8c0`（`0x14028a8c0`–`0x14028c12c`，6253 B） | 文本属性名与类型 |
| 纯色工具层 | `solidlayer` @ `0x1405df0a8` | `FUN_1402619a0`（2067 B） | `models/util/solidlayer` 工厂 |

## 3. 结论一：PKGV 包格式（`FUN_140327480`）

Ghidra 伪代码要点（变量名为反编译器生成）：

```c
FUN_1400630b0(&local_80, &local_e0, 8);                 // 读文件头 8 字节
iVar8 = FUN_140168560(local_e0, local_d0, "PKGV0025");  // 是否为新格式
if (iVar8 == -1) { iVar24 = 0x15; iVar8 = FUN_140168560(..., "PKGM0021"); }  // 旧格式 v21
else iVar24 = 0x19;                                     // v25
if (iVar8 < 0) FUN_14009a040("Cannot open %s, package is corrupted.\n", path);
if (iVar24 < iVar8) FUN_14009a040("Cannot open %s, version %i not supported.\n", path, iVar8);

FUN_14004e3b0(plVar13, local_res18, 4);                 // u32 条目数
if (uVar17 < (ulonglong)local_res18[0] * 0xc) goto corrupted;   // 至少 12 字节/条目
for (each entry) {
    FUN_1400630b0(&local_80, local_c0, 0x800);          // 0 结尾的条目名（最长 0x800）
    FUN_14004e3b0(plVar13, local_res20, 4);             // u32
    FUN_14004e3b0(plVar13, local_e8, 4);                // u32
    ... // 名字逐字符 FUN_14039377c()（小写化）
    // 跳过 ".dxs" (0x7378642e)、".gxs" (0x7378672e) 以及以 / \ ?// 开头的绝对路径
    if (name 不是以 .dxs/.gxs 结尾且不是绝对路径)
        FUN_1403282c0(vfs, &path, name);                // 加入 VFS 表，两个 u32 存到条目 +0x30 / +0x34
}
lVar10 = FUN_14004e1a0(plVar13, &local_a0);             // 目录结束处的文件偏移
for (each entry) entry->offset += lVar10;               // 两个 u32 中的第一个是相对目录末尾的偏移
// 校验：目录末尾 + offset + length 不得越过文件长度
```

与本项目的对应关系：

- `src/core.js` 的 `parsePkgHeader`：读取 32 字节魔数（取前 4 位 `PKGV`）→ `count` → 每条目「0 结尾路径 + u32 offset + u32 length」→ `dataStart = 目录末尾` → `absOffset = dataStart + offset`。**与伪代码完全一致**。
- WE 同时接受 `PKGV0025`（v25）和旧的 `PKGM0021`（v21），超过 v25 报「version not supported」。本项目对 `PKGV` 不限版本，比 WE 更宽松，不影响真实壁纸。
- `.dxs` / `.gxs` 与绝对路径条目在 WE 中不会进入 VFS；本项目按需读取条目，不受影响。

## 4. 结论二：MDLV 模型与顶点属性表（`FUN_1402b8c40`）

### 4.1 文件头

伪代码开头：

```c
pcVar18 = FUN_1400a7b70(local_990);          // 读 0 结尾标记
uVar14 = FUN_140168560(pcVar18, strlen, "MDLV0026");   // 与最高版本比较
if (0x1a < uVar14) { *param_3 = 0; return 0; }         // 超过 0x1a 拒绝
local_970 = FUN_140019880(local_990);        // u32 #1
uVar15    = FUN_140019880(local_990);        // u32 #2 → *(param_3 + 1)
uVar16    = FUN_140019880(local_990);        // u32 #3
```

实测文件头（`MDLV0021` 雨伞 / `MDLV0023` Miku 人物，十六进制）：

```
4d 44 4c 56 30 30 32 31 00   "MDLV0021\0"（9 字节）
09 00 80 01                  u32 #1 = 0x01800009
01 00 00 00                  u32 #2 = 1
01 00 00 00                  u32 #3 = 1
6d 61 74 65 72 69 61 6c 73 2f ... 00   "materials/雨伞.json\0"
00 × 28                      路径之后固定 28 字节
0f 00 80 01                  ← 网格块 flags = 0x0180000f
a0 78 00 00                  ← vertexBytes = 0x78a0 = 30880 → 30880 / 80 = 386 个顶点
```

即：**9 字节标记 + u32×3 + 0 结尾材质路径 + 28 字节**，随后是网格块 `[flags u32][vertexBytes u32][顶点…][indexBytes u32][u16 索引…]`。

### 4.2 顶点 stride 由 flags 查表得出

伪代码没有写死 stride，而是读网格块 `flags` 后逐位累加属性大小：

```c
// flags 合法性检查（若干位组合必须一致）…
iVar76 = 0; ... iVar74 = 0;
for (attr = 0; attr < 0x1c; attr++) {
    sum += ((&DAT_1405d4e20)[attr] & ~-( ((&DAT_1405d4f70)[attr] & flags) == 0 ));
}
local_4fc = sum;                                     // 顶点字节数 = Σ 启用属性大小
local_4f0 = FUN_1400a7bc0(stream, ...);              // vertexBytes
if (vertexBytes % local_4fc != 0) __debugbreak();    // 必须是 stride 的整数倍
...
uVar50 = (flags & 1) * 2 + 2;                        // 由 flags 低位决定的另一项步长
if (indexBytes % uVar50 != 0) __debugbreak();
```

从 `wallpaper64.exe` 直接读出这两张表（`0x1405d4e20` / `0x1405d4f70`，28 个槽位）：

| 槽位 | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 26 | 27 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 大小 | 12 | 16 | 12 | 12 | 16 | 16 | 16 | 8 | 8 | 12 | 16 | 8 | 12 | 16 | 8 | 12 | 16 | 8 | 12 | 16 | 8 | 12 | 16 | 8 | 12 | 16 | 16 | 4 |
| 标志 | 0x1 | 0x10000 | 0x2000000 | 0x2 | 0x4 | 0x800000 | 0x1000000 | 0x4000000 | 0x8 | 0x10 | 0x20 | 0x40 | 0x80 | 0x100 | 0x200 | 0x400 | 0x800 | 0x1000 | 0x2000 | 0x4000 | 0x20000 | 0x40000 | 0x80000 | 0x100000 | 0x200000 | 0x400000 | 0x8000 | 0x8000000 |

槽位 8（标志 `0x8`）是 UV。用这张表解释实测的三种顶点布局：

| 网格块 flags | 启用的属性（槽位@偏移+大小） | stride | UV 偏移 |
| --- | --- | --- | --- |
| `0x0180000f` | 0@0+12, 3@12+12, 4@24+16, 5@40+16, 6@56+16, 8@72+8 | **80** | 72 |
| `0x0181000e` | 1@0+16, 3@16+12, 4@28+16, 5@44+16, 6@60+16, 8@76+8 | **84** | 76 |
| `0x0000000f` | 0@0+12, 3@12+12, 4@24+16, 8@40+8 | **48** | 40 |

这正是本项目此前靠字节扫描实测到的 48 / 80 / 84 三种 stride 与 UV 位置——REA 的反编译给出了原因：**stride 不是固定值，而是 flags 位掩码对应的属性字节数之和**。

### 4.3 对实现的改进

`src/render.js` 的 `parsePuppetMdl` 已按此改写：

- 内置 `MDLV_ATTR_SIZES` / `MDLV_ATTR_MASKS`（上表）与 `mdlvLayout(flags)`，由网格块 flags 直接算出 stride 与 UV 偏移；
- 版本判断从只认 `MDLV0021` / `MDLV0023` 放宽为任意 `MDLV00xx`（WE 2.9.74 最高支持 `MDLV0026`）；
- 头部推算位置（路径结束 + 28 字节）优先，失败时再逐字节扫描回退，并用原三种固定 stride 兜底；
- 全部 15 个骨骼网格模型（32 个场景壁纸内）验证通过：`MDLV0021` 4 个（stride 80）、`MDLV0023` 11 个（stride 80 / 84 / 48）。

## 5. 结论三：文本对象属性（`FUN_14028a8c0`）

该函数把 scene.json 里文本对象的属性名注册到属性表（属性名 + 类型码 + 读写回调）。反编译中出现的属性名：

```
limitwidth  limitrows  limituseellipsis  blockalign  backgroundcolor  backgroundbrightness
pointsize   padding    spacing           maxwidth    maxrows
horizontalalign  verticalalign  anchor  outlinecolor  dropshadowcolor  pathdeformalign
```

其中 `pointsize`、`maxwidth` 为浮点（类型码 4），`padding`、`spacing` 为整数（类型码 1），`limitwidth` / `limitrows` 为布尔（类型码 6），`horizontalalign` / `verticalalign` / `anchor` / `blockalign` 为枚举字符串。

这与本项目文本图层使用的字段一致（`pointsize`、`size`、`padding`、`origin`、`scale`、`angles`、`color`、`alpha`、`brightness`、`horizontalalign`、`verticalalign`、`anchor`、`limitwidth`、`maxwidth`、`limitrows`、`maxrows`）；字号换算 `em ≈ pointsize × 4.5 × scale` 来自对 WE 真实参考帧的标定（见 `tools/e2e/we-ref.py`），REA 的伪代码没有直接给出这一比例（它藏在字体渲染的顶点/布局代码里），所以仍以参考帧比对为准。

## 6. 结论四：纯色工具层（`FUN_1402619a0`）

`models/util/solidlayer*.json` 不是贴图图层，而是 WE 内置的工具图层类型。反编译显示它从图层 JSON 读取：

```
material  width  height  fullscreen  nopadding  autosize  passthrough
solidlayer  projectlayer  instanced
```

其中 `solidlayer: true` 会给图层打上 `flags |= 0x200` 的标记（与 `fullscreen` 的 `|2`、`nopadding` 的 `|4`、`autosize` 的 `|8`、`passthrough` 的 `|0x20`、`projectlayer` 的 `|0x400`、`instanced` 的 `|0x800` 同一组位），`width` / `height` 缺省时取场景默认尺寸，`material` 指向材质（`materials/util/flat.json` 等，pass 为 flat 着色器，无贴图）。因此：

- 无特效的 solidlayer = 用图层颜色 / alpha / brightness 填充一个 `width × height` 的矩形——与本项目 `drawSolidLayer` 的做法一致；
- 材质带特效（音频条、渐变、滚动等）的 solidlayer 其颜色由着色器实时计算，静态基色只是整块纯色，本项目按 `stats.solidFx` 跳过，避免遮住画面。

## 7. 仍然无法离线复现的部分

REA 确认这些属于实时渲染管线（着色器 pass、FBO、粒子发射器、音频/鼠标输入），静态提取器不复现：粒子系统、godrays / waterwaves / blurprecise / colorgrading / bloom / scroll / 音频条等特效、音频响应、鼠标视差。这些仍是 `README.md` 与 `dist/使用说明.txt` 中列出的已知限制。

## 8. 复现提示

- REA 每次调用都会重新分析 `wallpaper64.exe`（约 8 分钟），建议一次只跑一个命令；两个并行的 Ghidra 进程曾因内存压力被系统终止。
- `rea trace` 的 `--snapshot` 只缓存证据，不会跳过导入分析；要快速迭代可在本机 Ghidra 12.1.4 里直接打开 `wallpaper64.exe` 建持久工程后用 Ghidra 自带反编译器查看同样的函数地址（`0x140327480`、`0x1402b8c40`、`0x14028a8c0`、`0x1402619a0`）。
- 原始分析结果（JSON 与伪代码）保存在 `%TEMP%\we-rea\`（`analyze-out.json`、`trace-*.json`、`dec-*.json`、`dec-*.c`），未纳入版本管理。
