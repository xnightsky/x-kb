---
title: 配置元编程（config meta-programming）速查
status: active
---

> 只列配置文件中属于**配置元编程（config meta-programming）** 的关键字——控制配置本身如何被继承、启用、条件判定和覆盖。

---

## 继承（extends）

从基础文件派生，只写增量。

| 关键字 | 控制什么 | 取值 |
|---|---|---|
| `extends` | **多文件继承**，左→右折叠，后覆前 | 字符串/数组；支持 `${X_KB_HOME}` `${REPO_ROOT}` |

**场景**：消费者不想维护完整拓扑，只写本仓特有的节点/场景/覆盖，继承 base 拿到所有生产默认值。

**实现**：左→右依次折叠合并。无通用数组策略——各段按字段硬编码：
- `skills` 按 id：`sub_modes`/`entry_signals` 去重追加，`gates` 按 `sub_mode` 锁冲突（同 sub_mode 异内容报错），其余标量覆盖。
- `cli.nodes` 按 id：`kind` 跨继承不可变（冲突报错），`args` 浅合并，其余标量覆盖。
- `cli.flow.machines` 按 id upsert。
- `cli.scenarios` 同 id 整项替换。
- `cli.hook.injection.<kind>.override` 按 when 键合并（同 when 整项替换、新 when 追加、base 独有保留）。

---

## 总闸（enable）

整条链路是否激活。

| 关键字 | 控制什么 | 取值 |
|---|---|---|
| `cli.enable` | KB 路由总开关 | `boolean`，默认 true |

**场景**：临时关闭 KB 路由系统而不删除配置，或分环境控制（如测试环境关闭）。

**实现**：Boolean gate。CLI/kb-routing 入口判断：`false` 时跳过所有路由逻辑直接返回无操作。默认 `true`。

---

## 条件表达式（when）

条件匹配后触发某个行为。

| 用法 | 位置 | 条件语义 | 评估时机 |
|---|---|---|---|
| `override[].when` | hook 覆盖 | `{host, model, situation}` 确定性匹配 | 配置加载/投影时 |

**场景**：同一份配置需要在不同宿主/模型环境下行为不同——例如 Claude 用字节计量停滞、Pi 用回合计量。

**实现**：Selector 匹配。从运行时上下文取已知属性（`host`、`model`、`situation`）与 `when` 声明的选择器做确定性匹配（省略维即 `*` 匹配任意，最具体者胜）。匹配则进入该规则的覆盖逻辑。当前唯一使用者是 `override`。

---

## 覆盖（override）

条件命中后就地覆写父级字段。

| 关键字 | 控制什么 | 取值 |
|---|---|---|
| `override[]` | 条件覆盖规则数组 | array |
| `override[].when` | 命中条件（复用 when） | selector |
| `override[].then.<key>` | 被覆盖字段（收于 `then` 子对象）及覆盖值 | 按字段类型 |

**场景**：默认的停滞检测参数（阈值、事件、单位）对某些宿主不合理，不改 base 文件、不提 PR，写覆盖让本机生效。

**实现**：Array of rules。投影时遍历 override，命中的按具体度（`when` 非 `*` 维数）升序、其余字段**深合并**（plain object 递归，数组与标量整体替换）叠加到父级字段之上。未匹配则跳过。结构本身是通用的（可覆盖任意字段），当前实际只在 `hook.injection.staleness` 中使用。
