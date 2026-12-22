# Ember 画布文件格式 v4（C0-A package 契约已实现）

> 上位契约：[contract.md](contract.md)；方案：[plan-v2-rewrite.md](plan-v2-rewrite.md) §3。本文件是画布磁盘格式的唯一事实源。
> 实现状态：`packages/canvas-format` 已在 CR-20261118-03 C0-A 落地 types、inspection、validate、mutate/inverse；`src/app/canvas/format.ts` 仍只负责信封解析与序列化，生产适配与真实调用方接线属于 C0-B。本文不把 package 完成等同于 UI/真机验收完成。

## 1. 文件与 schema

- 路径：`.workbench/canvas/<id>.canvas.json`；`schemaVersion: 4`。
- **版本表**：v1（拒开）→ v2（可读，写回升当前版本）→ v3（可读，写回升当前版本）→ v4（当前）。
- **v2 → v3 单向兼容（2026-11-28）**：读入 `schemaVersion: 2` 时按 v3 解析（缺省端口/端点规则不变），首次保存写回 `schemaVersion: 3`；v3 文件不会被旧版 Ember 接受（旧版报 `E_UNSUPPORTED_VERSION`）。升级只为新增 `split/merge` 节点类型，不迁移既有节点字段。
- **v3 → v4 单向兼容（2026-11-28）**：读入 `schemaVersion: 2/3` 时按 v4 解析并归一，首次保存写回 `schemaVersion: 4`；v4 文件不会被旧版 Ember 接受（旧版报 `E_UNSUPPORTED_VERSION`）。**v4 的升级理由仅为新增 `route`/`fetch` 节点类型**（M2/M3 落地）；`4ca6a6f` 的 edge `style` 与 `meta.aiContext` 在 v3 下即有效，不构成升版理由，v3→v4 不迁移、不丢弃这些字段。
- **坐标口径（CR-20261117-02 裁定）**：节点 `x/y` 一律为绝对世界坐标，是唯一位置真相；可选 `lastOrigin: { x, y }` 仅为恢复内存原点的提示（非权威、不参与位置计算），缺失或非法时按 `(0, 0)` 处理。package 不另建 `lastOrigin` 校验或坐标语义。
- 节点八类：`document | media | text | group | ai | prompt | split | merge`（`ai`/`prompt` 为 CR-20261121-53 落地的 AI 执行链节点：`ai` 曾为扩展点 X2 预留槽位，现渲染与执行已实现；`prompt` 为提示词节点；`split`/`merge` 为 2026-11-28 落地的长文本处理节点）。缺 `type` 是旧 v2 兼容输入，只读投影按 `text` 处理，不回写该字段。
- **公共节点字段**：`id` 为非空字符串，`x/y` 为有限数；`label` 若存在须为 string；`ports` 若显式存在须为非空数组；可选 `w/h` 若显式存在须为有限数且 `> 0`、`<= 10000`，缺失不补值。未知顶层、节点、端口、端点和连线字段原样保留，但保留字段不能借“未知扩展”绕过规则。
- **媒体节点**：`media` 节点必须带 `kind: 'image' | 'audio' | 'video'`（对应 contract §0 媒体三类；v1 画布的 `image` 节点升级为 `media` + `kind: 'image'` 仍属未启动的 v1 升级目标，不是当前实现）。
- **组关系**：单源可选字段 `parentId?: string`。非 group 节点可指向一个已存在的 group；group 自身携带 `parentId` 即为嵌套，引用不存在或指向非 group 均为 `E_SCHEMA_GROUP`。不引入 `children` 双向冗余，C0 不提供组建/解组 UI。
- 端口：`Port { id, dir: 'in'|'out', name? }`（`name` 为扩展点 X3 预留）；缺 `ports` 时投影为 `in/out` 各 1。显式端口 id 在节点内唯一，可跨节点重复；`name` 若存在须为 string。
- 连线：`{ id, from: {nodeId, portId}, to: {nodeId, portId}, label?, flow? }`；`flow` 为扩展点 X1 预留，`label/flow` 若存在须为 string。缺 `from.portId` 投影为 `out`，缺 `to.portId` 投影为 `in`；方向必须 out→in。
- **路径保留字段**：文本节点正文沿用 `label`；document 节点必须含非空 string `docPath`。任何节点出现 `docId`、非 document 节点携带 `docPath` 均为 `E_SCHEMA_PATH_REF`；判断使用 own-property 存在性。缺 `type` 时先按 text 投影，再执行该约束。package 只保存路径字符串，外部改名别名解析归 app/Core。
- **AI 执行链节点（CR-20261121-53）**：`ai` 节点可选 `model?: string`（选用模型 id，未选择缺省）；`prompt` 节点可选 `text?: string`（多行提示词正文，缺省视为空提示词）。两者若存在必须是 string（否则 `E_SCHEMA_FIELD`），且禁止跨类型携带——非 `ai` 节点携带 `model`、非 `prompt` 节点携带 `text` 均为 `E_SCHEMA_FIELD`。两者缺省端口投影为 in/out 各 1（与文本节点同口径），可参与端口连线。执行语义（追加模式）：仅 `document → ai` 收为素材（一篇/多篇，按连线顺序按节点去重）；`prompt` 邻居方向无关，作为节点指令（多条按连线顺序拼接，空提示词跳过）。AI 出边不写入任何既有文档或文本节点——`ai → document`、`ai → text` 都不是输出目标，执行时一律忽略。无上游文档且节点指令非空时，节点指令直接作为独立生成器的输入；只有节点指令为空且无素材文档时才判定空输入并拒绝执行。有素材但无提示词时用内置默认指令。运行结果始终写成一个**新** `text` 节点：落在 AI 节点右侧一个间距处（右侧被占用时按其阻塞节点的实际高度向下让位），并以 `ai.out → 新节点.in` 连线接上；`addNode + addEdge` 作为同一批命令原子提交，任一失败整批不应用，既有文档与既有文本节点一律不改动。`updateNode.changes` 白名单扩至 `label/docPath/w/h/text/model`（string 或 null，null 为删除；后随结果来源补丁扩至 `meta`，对象整体替换、null 删除）。
- **结果来源与整链穿透（2026-12-01，不升 schema 版本）**：系统生成的 `text` 结果节点写入 `meta.generatedBy = <上游 AI 节点 id>` 与 `meta.generatedAt`（ISO 8601）。整链识别遇到 `A → R → B` 时，仅当 R 为 `text`、`meta.generatedBy === A.id`、且 R 恰好单入（来自 A）单出（到 B）才把该段视作 A→B 的链路段；手工文本（无标记或标记不匹配）在此断开。首版每个 AI 至多一条入边，多输入时预检卡置灰并写明原因。重跑绝不覆盖旧结果：在旧 R 旁新建新结果，将 `旧R → B` 原子改接为 `新R → B`，同时把旧 R 向左上微移 16px 并写入 `meta.historical: true`（保留 `generatedBy/generatedAt`）。推移、来源标记与历史标记都是持久化画布数据，与改线同批命令提交、一次撤销整体还原；灰化只是渲染层对 `meta.historical` 的表达。
- **长文本处理节点（2026-11-28）**：`split` 节点可选 `mode?: 'split' | 'refine'`（缺省 `split`）、`chunkChars?: number`（目标块大小；缺省按 provider 预算，运行时夹在 `[500, 100000]`）、`text?: string`（refine 模式的提炼提示词）、`model?: string`（提炼模型）；`merge` 节点可选 `text?: string`（汇总提示词）与 `model?: string`。`mode/chunkChars` 仅允许出现在 `split`，跨类型携带为 `E_SCHEMA_FIELD`；`chunkChars` 须为有限正数。两者缺省端口投影为 in/out 各 1。执行语义：`document → split` 收集素材，`split` 执行后向右侧生成 N 个 `text` 子块（并连 `split → text`），子块只带 `chunkIndex/sourceNodeId`，默认是可编辑 text；refine 模式先在内存逐块流式提炼，全部结束后一次性提交「删旧块 + 建新块 + 连线」的单条历史，中途取消不写任何块、不新增历史；单块提炼失败保留原始文本并允许卡片上单块重试（重试成功只记一条 `updateNode` 历史）。重跑 split 以当前上游原文重新切分；检测到块被编辑或块有下游连线时需二次确认，确认后整批覆盖。`text → merge` 按连线顺序收集输入当前内容，`merge → text` 或 `merge → 空 document` 为输出，输入总字符超过 provider 预算时拒绝执行且不产生输出。
- `side` 不是 v3 端口模型；若作为未知扩展出现，只被保留，不参与校验、方向或投影。
- zoom 是 viewport-only，不属于 v3 落盘字段；实现缩放范围为 **0.05–8**，不参与文件校验。

## 2. 校验规则（I9，C0-A 已实现）

> `document.ts` 的 `inspect` 是唯一规则执行源；`validate.ts` 只调用一次 `inspect` 并返回同一结果包装，恒有 `valid === (issues.length === 0)`。非空 `mutate` 批次与 R8 只读判定消费同一 inspection，禁止另写判定规则。空文件、非法 JSON、非 v4（v2/v3 允许读入）或 v2 以下版本、缺 nodes/edges 数组仍是 app 信封层的致命 `E_FORMAT/E_UNSUPPORTED_VERSION`，不在 package 内重复处理。

1. 节点 id、连线 id 分别在各自命名空间唯一；节点与连线允许同 id。重复 id 的后出现项报 `E_SCHEMA_ID_DUP` 并隔离，首项是唯一引用目标。
2. 连线引用的节点与端口必须存在；方向必须 out→in；完全相同的 `{from.nodeId,from.portId} → {to.nodeId,to.portId}` 对不得重复。
3. 同一输出端口可分叉多条、同一输入端口可汇入多条；合法自环保留。只有完全相同的端口对重复才拒绝。
4. 组不嵌套、不参与连线；`parentId` 必须引用存在的 group。
5. document 路径引用遵守 §1 保留字段约束；document 缺 `docPath` 与显式空串/非 string 分别报 `E_SCHEMA_PATH_REF` 与 `E_SCHEMA_FIELD`。
6. 显式存在但非法的 `type/ports/portId` 不得被兼容缺省掩盖；zoom 不参与 inspection。
7. 节点 `w/h` 按 own-property 校验：显式存在必须是有限数且 `(0, 10000]`，否则 `E_SCHEMA_FIELD`，路径为 `/nodes/<i>/w` 或 `/nodes/<i>/h`；缺失不报错、不补值，投影原样保留显式字段。渲染层缺失时回退 160×96 属于 app 只读视图行为（CR-20261118-05 §4.2），不写回磁盘、不改变“最小形状”语义。

结构化 issue 至少含 `code/path/message`，并按位置携带 `nodeIndex/nodeId` 或 `edgeIndex/edgeId`。issues 按 nodes→edges、数组索引及固定规则顺序稳定生成。

| code | 触发条件 |
|---|---|
| `E_SCHEMA_FIELD` | 显式字段类型/取值非法，或必要结构缺失 |
| `E_SCHEMA_ID_DUP` | 节点、边或节点内端口 id 重复 |
| `E_SCHEMA_EDGE_REF` | 边引用的节点/端口不存在，或同端口对重复 |
| `E_SCHEMA_PORT_DIR` | 端口 `dir` 非法，或连线方向非 out→in |
| `E_SCHEMA_GROUP` | 组嵌套、组参与连线，或 `parentId` 引用不存在/指向非 group |
| `E_SCHEMA_PATH_REF` | document 节点缺 `docPath`、任何节点出现 `docId`，或非 document 节点携带 `docPath` |

**R8=A 门禁**：原始文档、issues、渲染投影三者分离。坏 node/edge 及不可解析的关联边只从投影跳过，合法部分仍可显示；原始数组、坏条目和未知字段原样保留。任一 issue 使整幅画布禁止 mutate/save，外部修复并重新打开后才解除；不得把过滤后的投影作为下一次保存文档。

## 3. v1 → 当前版本升级（挂 Backlog）

- **当前裁决（CR-20261118-03 R3=B，沿 CR-20261117-04 §11.1）**：无 v1 `.canvas.json` 样本，**不启动** v1 升级；v1 文件一律报 `E_UNSUPPORTED_VERSION`，不静默升级、不改写字节（由 `src/app/canvas/format.ts:56-61` 执行，`tests/app/canvas/format-fixtures.test.ts` 钉为契约）。
- **目标语义（仅将来提供真实 v1 样本并另立升级 CR 后实现）**：读入 v1 → 旧 edge 两端挂默认端口、v1 `image` 节点 → 当前版本 `media` + `kind: 'image'`、坏 bookmark/边丢一条不炸整张；首次写回当前版本时原文件保留 `<原名>.v1.bak`。
- **基础设施现状**：`.v1.bak` 的 Rust 侧已实现（`src-tauri/src/vault/canvas.rs`：`BACKUP_SUFFIX = ".v1.bak"`、`backup_v1` 分支只增不删；`commands.rs` 已接 `backup_v1` option），仅前端升级触发路径（v1 schema 定死 + 迁移 + 以 `backupV1: true` 调用 save）未接通；C0-A 不提供 `upgrade.ts`，后续须另立升级 CR。

## 4. 完整 v4 结构、投影与可逆命令

### 4.1 字段结构 schema

以下用 JSON Schema 2020-12 记号描述单条目字段结构；`additionalProperties: true` 是无损扩展保留，不表示保留字段可绕过 §2。跨条目 id 唯一性、节点/端口引用、端口对重复、out→in、组关系等由 inspection 执行，不能仅靠 JSON Schema 表达。

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "required": ["schemaVersion", "nodes", "edges"],
  "properties": {
    "schemaVersion": { "const": 4 },
    "nodes": { "type": "array", "items": { "$ref": "#/$defs/node" } },
    "edges": { "type": "array", "items": { "$ref": "#/$defs/edge" } }
  },
  "additionalProperties": true,
  "$defs": {
    "port": {
      "type": "object",
      "required": ["id", "dir"],
      "properties": {
        "id": { "type": "string", "minLength": 1 },
        "dir": { "enum": ["in", "out"] },
        "name": { "type": "string" }
      },
      "additionalProperties": true
    },
    "endpoint": {
      "type": "object",
      "required": ["nodeId"],
      "properties": {
        "nodeId": { "type": "string", "minLength": 1 },
        "portId": { "type": "string", "minLength": 1 }
      },
      "additionalProperties": true
    },
    "node": {
      "type": "object",
      "required": ["id", "x", "y"],
      "properties": {
        "id": { "type": "string", "minLength": 1 },
        "x": { "type": "number" },
        "y": { "type": "number" },
        "w": { "type": "number", "exclusiveMinimum": 0, "maximum": 10000 },
        "h": { "type": "number", "exclusiveMinimum": 0, "maximum": 10000 },
        "type": { "enum": ["document", "media", "text", "group", "ai", "prompt", "split", "merge"] },
        "ports": {
          "type": "array",
          "minItems": 1,
          "items": { "$ref": "#/$defs/port" }
        },
        "label": { "type": "string" },
        "parentId": { "type": "string", "minLength": 1 },
        "docPath": { "type": "string", "minLength": 1 },
        "kind": { "enum": ["image", "audio", "video"] },
        "model": { "type": "string" },
        "text": { "type": "string" },
        "mode": { "enum": ["split", "refine"] },
        "chunkChars": { "type": "number", "exclusiveMinimum": 0 },
        "meta": {
          "type": "object",
          "properties": {
            "generatedBy": { "type": "string", "minLength": 1 },
            "generatedAt": { "type": "string" },
            "historical": { "type": "boolean" }
          },
          "additionalProperties": true
        }
      },
      "allOf": [
        { "not": { "required": ["docId"] } },
        {
          "if": {
            "properties": { "type": { "const": "document" } },
            "required": ["type"]
          },
          "then": { "required": ["docPath"] },
          "else": { "not": { "required": ["docPath"] } }
        },
        {
          "if": {
            "properties": { "type": { "const": "media" } },
            "required": ["type"]
          },
          "then": { "required": ["kind"] }
        },
        {
          "if": {
            "properties": { "type": { "const": "group" } },
            "required": ["type"]
          },
          "then": { "not": { "required": ["parentId"] } }
        },
        {
          "if": { "not": { "properties": { "type": { "enum": ["ai", "split", "merge"] } } } },
          "then": { "not": { "required": ["model"] } }
        },
        {
          "if": { "not": { "properties": { "type": { "enum": ["ai", "prompt", "split", "merge"] } } } },
          "then": { "not": { "required": ["text"] } }
        },
        {
          "if": { "not": { "properties": { "type": { "const": "split" } } } },
          "then": { "not": { "anyOf": [{ "required": ["mode"] }, { "required": ["chunkChars"] }] } }
        }
      ],
      "additionalProperties": true
    },
    "edge": {
      "type": "object",
      "required": ["id", "from", "to"],
      "properties": {
        "id": { "type": "string", "minLength": 1 },
        "from": { "$ref": "#/$defs/endpoint" },
        "to": { "$ref": "#/$defs/endpoint" },
        "label": { "type": "string" },
        "flow": { "type": "string" }
      },
      "additionalProperties": true
    }
  }
}
```

### 4.2 字段表

| 载体 | 字段 | 必需 | 规则与缺省 |
|---|---|---|---|
| 文档 | `schemaVersion` | 是 | 恒为 `4`；`2/3` 允许读入并首次保存升级为 4，其余版本由 app 信封层拒绝 |
| 文档 | `nodes/edges` | 是 | 原始 `unknown` 条目数组；inspection 不物理删坏条目 |
| 文档 | `lastOrigin` | 否 | 非权威内存原点提示；非法时 app 按 `(0,0)`，package 不校验 |
| 节点 | `id/x/y` | 是 | id 非空 string；x/y 有限数、绝对世界坐标 |
| 节点 | `w/h` | 否 | 有限数且 `(0, 10000]`；缺失不补、不写回，渲染层回退 160×96 |
| 节点 | `type` | 否 | 八类之一；仅缺失投影为 text，显式 null/空串/非法值报错 |
| 节点 | `ports` | 否 | 仅缺失投影为默认 in/out；显式空数组、null 或非法端口报错 |
| 节点 | `label` | 否 | string，空串合法；文本正文使用此字段 |
| 节点 | `parentId` | 否 | 非空 string；非 group 指向 group，group 携带即嵌套 |
| document | `docPath` | 是 | 非空 string；缺失为 `E_SCHEMA_PATH_REF`，显式非法为 `E_SCHEMA_FIELD` |
| media | `kind` | 是 | `image/audio/video` |
| split | `mode` | 否 | `split/refine`；缺省 `split`；仅 `split` 允许携带 |
| split | `chunkChars` | 否 | 有限正数（目标块大小）；运行时夹在 `[500, 100000]`；仅 `split` 允许携带 |
| ai/split/merge | `model` | 否 | string；仅这三类允许携带（其余为 `E_SCHEMA_FIELD`） |
| ai/prompt/split/merge | `text` | 否 | string；仅这四类允许携带（其余为 `E_SCHEMA_FIELD`） |
| text | `chunkIndex` | 否 | 非负整数；仅 split 生成的块携带，与 `sourceNodeId` 成对 |
| text | `sourceNodeId` | 否 | 非空字符串（来源 split 节点 id）；与 `chunkIndex` 成对 |
| 节点 | `meta` | 否 | 对象（无损扩展）；`generatedBy` 非空 string=生成该结果节点的 AI id，`generatedAt`=ISO 8601 首次落地时间，`historical: true`=已被重跑取代的历史版本。非法形状按缺省忽略；本字段不构成升版理由 |
| 任意节点 | `docId` | 禁止 | own-property 出现即 `E_SCHEMA_PATH_REF` |
| 非 document | `docPath` | 禁止 | own-property 出现即 `E_SCHEMA_PATH_REF` |
| 端口 | `id/dir` | 是 | id 节点内唯一；dir 为 `in/out` |
| 端口 | `name` | 否 | string |
| 端点 | `nodeId` | 是 | 非空 string，必须引用可解析节点 |
| 端点 | `portId` | 否 | from 缺省 out、to 缺省 in；显式非法不触发缺省 |
| 连线 | `id/from/to` | 是 | id 在 edges 内唯一；端点结构如上 |
| 连线 | `label/flow` | 否 | string；flow 为 X1 预留 |

### 4.3 合法、旧 v2 与坏条目示例

合法示例（显式端口与端点）：

```json
{
  "schemaVersion": 4,
  "nodes": [
    {
      "id": "doc",
      "type": "document",
      "docPath": "notes/a.md",
      "x": 40,
      "y": 80,
      "ports": [
        { "id": "in", "dir": "in" },
        { "id": "out", "dir": "out" }
      ]
    },
    {
      "id": "note",
      "type": "text",
      "label": "摘要",
      "x": 360,
      "y": 80,
      "ports": [
        { "id": "in", "dir": "in" },
        { "id": "out", "dir": "out" }
      ]
    }
  ],
  "edges": [
    {
      "id": "e1",
      "from": { "nodeId": "doc", "portId": "out" },
      "to": { "nodeId": "note", "portId": "in" },
      "label": "引用"
    }
  ]
}
```

旧 v2 缺省示例：下列文档无 issues；投影为两个 text 节点、每节点默认 in/out，边的 from/to 分别补投影端口 out/in。原文不会因此增加 `type/ports/portId`。

```json
{
  "schemaVersion": 2,
  "nodes": [
    { "id": "a", "label": "", "x": 0, "y": 0 },
    { "id": "b", "x": 200, "y": 0 }
  ],
  "edges": [
    { "id": "legacy", "from": { "nodeId": "a" }, "to": { "nodeId": "b" } }
  ]
}
```

坏条目示例：`nodes[1].x` 为 string，第一条边因此引用不可解析节点；projection 只含 `a/b` 和 `good`，但原始 `bad`、两条边及 `custom` 字段都仍在原文中。任一 issue 触发 R8 整幅只读，不能保存“修复后”的过滤投影。

```json
{
  "schemaVersion": 4,
  "nodes": [
    { "id": "a", "x": 0, "y": 0, "custom": { "kept": true } },
    { "id": "bad", "x": "1", "y": 0 },
    { "id": "b", "x": 200, "y": 0 }
  ],
  "edges": [
    { "id": "bad-edge", "from": { "nodeId": "bad" }, "to": { "nodeId": "b" } },
    { "id": "good", "from": { "nodeId": "a" }, "to": { "nodeId": "b" } }
  ]
}
```

### 4.4 inspection 与 projection

`inspect(document)` 返回：

```ts
{
  issues: readonly CanvasSchemaIssue[];
  projection: {
    nodes: readonly CanvasNode[]; // type/ports 已规范化
    edges: readonly CanvasEdge[]; // from/to.portId 已规范化
  };
}
```

- 投影只读、不修改原对象；仅合法条目进入投影，重复 id 后项及其不可解析关联边被隔离。
- 缺省只发生在 projection；不得把投影反写成整张保存文档，也不得在 serializer 中做字段级默认补全或形状规范化。
- `CanvasNode/CanvasEdge` 的未知扩展字段继续保留；`side` 不获得任何方向语义。
- **label 回退边界**：package 投影不复制 app 渲染的“缺省/空串 label 回退 id”语义。缺 label 仍缺、空串仍为空串；是否显示 id 是 app 渲染层决定，不能反写磁盘。
- **w/h 保留边界**：投影不做尺寸规范化或默认补全；合法显式值原样保留，缺失仍缺失，160×96 回退只在 app 渲染层。

### 4.5 mutate 命令与最小形状

```ts
type CanvasCommand =
  | { kind: 'move'; entries: readonly { id: string; dx: number; dy: number }[] }
  | { kind: 'addNode'; node: CanvasNodeInput; index?: number }
  | { kind: 'removeNode'; id: string }
  | { kind: 'addEdge'; edge: CanvasEdgeInput; index?: number }
  | { kind: 'removeEdge'; id: string }
  | { kind: 'updateNode'; id: string;
      changes: { label?: string | null; docPath?: string | null;
                 w?: number | null; h?: number | null;
                 text?: string | null; model?: string | null;
                 mode?: 'split' | 'refine' | null; chunkChars?: number | null;
                 meta?: Record<string, unknown> | null } };
```

- `move.entries` 与既有 `CanvasMoveCommand` 同形，保存相对 delta；C0-B 才接统一 controller/history。
- `addNode` 要求 id/x/y，`addEdge` 要求 id/from/to；端点可缺 portId。`index` 只是数组位置元数据，不写入条目。
- 新建只持久化显式输入和必要字段：不自动落 `type/ports/portId`，也不补 `w/h`，不删除显式未知字段。未触碰条目保持严格对象引用与字段集，顶层未知字段保持不变。
- `updateNode` 仅允许 own-property `label/docPath/w/h/text/model/mode/chunkChars/meta`，至少一项且不得夹带其他键；string 为设置、null 为删除（`w/h` 为 number 设置、null 删除；`mode` 为枚举或 null；`chunkChars` 为 number 或 null；`meta` 为对象整体替换、null 删除）。`w/h` 只接受有限数且 `(0, 10000]`，非数字、`NaN`、`Infinity`、`<= 0` 或 `> 10000` 报 `E_MUTATE_COMMAND` 且不改文档。document 删除 docPath、text 新增 docPath、document 写入空 docPath 均由同一 inspection 拒绝。`text`/`model`/`mode`/`chunkChars` 的跨类型约束由 inspection 执行（CR-20261121-53、v3）。
- 命令在结构共享草稿上依序应用，每条之后重新 inspect。任一失败整批不应用，原始 document、条目对象及字节表示不被触碰。

失败形态：

```ts
// 非空批次开始前，原文已有 issues：R8 整幅写锁
{ ok: false; kind: 'document'; issues: readonly CanvasSchemaIssue[] }

// 命令形状/目标错误，或该命令执行后产生 schema issues
{
  ok: false;
  kind: 'command';
  errors: readonly {
    commandIndex: number;
    code: CanvasSchemaIssueCode | 'E_MUTATE_COMMAND' | 'E_MUTATE_TARGET';
    message: string;
    path?: string;
  }[];
}
```

`E_MUTATE_COMMAND` 表示命令自身形状非法，`E_MUTATE_TARGET` 表示目标不存在；它们只属于 package，不新增 Rust/IPC 错误码。命令后 schema issues 原样映射其 code/path，并归入当前 `commandIndex`。

### 4.6 inverse、整批 undo/redo 与序列化

成功结果含新 `document`、同源 `inspection` 及已排成可直接整批 undo 顺序的 `inverse`：

| 原命令 | inverse |
|---|---|
| `move` | 同序、同条目的 `-dx/-dy` |
| `addNode/addEdge` | 对应 `removeNode/removeEdge` |
| `removeEdge` | 以完整原快照和原 index `addEdge` |
| `removeNode` | 同事务级联删除全部 incident edges；inverse 先按原 index `restoreNode` 原快照，再按各原 index `addEdge` 全部原快照 |
| `updateNode` | 以完整原快照和原 index `restoreNode`，恢复字段集、引用与键序（含原字段缺失、空串及 `w/h`） |

`restoreNode` 是 inverse 专用命令，形状为 `{ kind: 'restoreNode', entry: <原始条目完整快照>, index }`。目标 id 已位于原 index 时按该索引整条精确替换；目标 id 不存在时按原 index 插回整条快照。两种路径都直接采用原 `entry` 引用，不重建对象、不裁剪未知字段、不改变键序；其反向结果分别为当前条目的 `restoreNode` 快照或 `removeNode`。

多命令结果把各命令 inverse 按命令逆序展开，单个 removeNode 内部仍保持 node→edges。调用方把 `result.inverse` 整体再传给 `mutate` 即 undo，不得再反转；把原 commands 按原顺序再传即 redo。逆恢复快照属于显式完整条目，因此保持全部字段与最小形状语义；undo 恢复原始条目后，redo 正向重放原 commands 必须再次得到相同字段集、键序与字节。

保存仍由 app serializer 使用 **2 空格缩进 + 末尾换行**。未触碰保存、第二次序列化、级联删除恢复及整批 undo/redo 必须字节稳定；该组合由 `tests/packages/canvas-format/preservation.test.ts` 直接验证，package 自身不 import app。

## 5. 如何新增一种节点类型（节点注册表 D4）

所有节点类型的生命周期由 `src/app/canvas/node-registry.ts` 的 `NODE_TYPE_SPEC` 统一管理。新增类型**不再修改任何分发核心文件**。

### 5.1 步骤

1. **schema（仅当需要新持久字段）**：在 `packages/canvas-format/src/types.ts` 增加节点接口，并加入 `CanvasNode` 联合类型；如需校验/投影，同步更新 `document.ts` / `mutate.ts`。
2. **尺寸**：在 `src/app/canvas/node-size-spec.ts` 的 `NODE_BOX_SIZE` 增加该类型的 `{ width, height }`（`Record<CanvasNodeType, …>` 会在遗漏时报编译错误）。`node-layout.nodeSizeOf` 与注册表共用这一张表，不得另写固定尺寸分支。
3. **注册表**：在 `NODE_TYPE_SPEC` 增加一条 `NodeTypeSpec`。`Record<CanvasNodeType, NodeTypeSpec>` 会在遗漏时报编译错误。若该类型需要出现在「拉线落空」菜单，补 `connection: { order, label }`。
4. **卡片（仅当需要新视觉结构）**：新建 card 模块，并在 `NodeCardRenderContext.renderers` 中注入、于该 spec 的 `cardFactory` 调用；复用现有原语则无需新文件。

### 5.2 NodeTypeSpec 字段

| 字段 | 作用 |
|---|---|
| `type` | 节点类型，必须与 `CanvasNodeType` 一致 |
| `label` / `width` / `height` | 默认标题与世界盒尺寸；`width/height` 必须取自 `NODE_BOX_SIZE[type]` |
| `createInput(point, ctx, extra?)` | 纯工厂：由落点（及类型专属 `extra`）构造 `CanvasNodeInput`；`ctx.makeId` / `ctx.connectionPorts` 由 app 注入 |
| `cardFactory(ctx)` | 渲染入口；`ctx.renderers` 提供 `simple/document/media/ai/step/route/fetch` 原语 |
| `runKind` | `'none' \| 'route' \| 'fetch'`，驱动 `dispatchNodeRun` |
| `menu` | `{ group, label, action? }`；`action` 非空时自动出现在右键「新建」菜单（图标仍由展示层按类型提供） |
| `connection?` | `{ order, label }`；登记后自动出现在拉线落空菜单，按 `order` 排序（文档/文章等特殊流不走此表） |
| `classNames` | `node-class-names` 的键，供按类型取样式 |
| `cardTag` | 写回 `dataset.nodeType` 的标记；`null` 表示不设置（文本/组节点） |

### 5.3 示例（最小文本类节点）

```ts
// src/app/canvas/node-size-spec.ts
quote: { width: 220, height: 96 },

// src/app/canvas/node-registry.ts
quote: {
  type: 'quote',
  label: '引用',
  width: NODE_BOX_SIZE.quote.width,
  height: NODE_BOX_SIZE.quote.height,
  createInput: (point, ctx) => ({
    id: ctx.makeId(), x: point.x, y: point.y, type: 'quote', label: '引用',
  }),
  cardFactory: (ctx) => ctx.renderers.simple(ctx.item, ctx.node),
  runKind: 'none',
  menu: { group: 'text', label: '引用节点', action: 'addQuote' },
  connection: { order: 15, label: '新建引用节点' },
  classNames: 'simple',
  cardTag: null,
},
```

### 5.4 约束

- 注册表位于 app 层（`src/app/canvas`），可依赖 DOM/React；`packages/canvas-format` 必须保持纯净，不 import app、不 import React。
- 分派核心（`node-layer.ts`、`canvas-interactions.ts`、`node-run-dispatch.ts`）只允许读注册表，不得再出现 `node.kind === 'xxx'` / `type === 'xxx'` 的逐类型分支。
- 尺寸只有 `node-size-spec.ts` 一个事实来源；`node-layout.nodeSizeOf` 只按 `FixedSizeNodeKind` 查表，禁止再写 `if (kind === 'xxx')` 尺寸分支。
- 右键「新建」菜单与拉线落空菜单的条目均来自 `NODE_TYPE_SPEC`（`menu.action` / `connection`），新增类型无需改 `CanvasMenus.tsx`；图标是展示层装饰，未登记时留空；文档选择器、新建文章等特殊流例外。
- `tests/app/canvas/node-type-coverage.test.ts` 会自动遍历注册表，校验每个类型都具备 schema / 渲染 / 运行 / 菜单能力；新增类型若漏字段会直接红灯。
