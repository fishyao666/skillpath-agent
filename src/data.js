/* SkillPath - Agent 开发领域知识模型
 * 全局命名空间：window.SkillPathData
 * 说明：所有引用链接为公开权威来源，学习材料中的 [n] 对应 citations 数组下标。
 */
(function (global) {
  'use strict';

  var citations = {
    openaiApi: { label: 'OpenAI API Reference - Chat Completions', url: 'https://platform.openai.com/docs/api-reference/chat', note: 'messages / role / token 用量的权威定义' },
    openaiTools: { label: 'OpenAI - Function Calling Guide', url: 'https://platform.openai.com/docs/guides/function-calling', note: '工具定义、返回结构与执行边界' },
    anthropicTools: { label: 'Anthropic - Tool Use', url: 'https://docs.anthropic.com/en/docs/build-with-claude/tool-use', note: '工具调用生命周期与 tool_result' },
    cot: { label: 'Wei et al., Chain-of-Thought Prompting (2022)', url: 'https://arxiv.org/abs/2201.11903', note: '少样本推理示例的经典依据' },
    react: { label: 'Yao et al., ReAct (2022)', url: 'https://arxiv.org/abs/2210.03629', note: '推理与行动交替的 Agent 循环' },
    memb: { label: 'Packer et al., MemGPT (2023)', url: 'https://arxiv.org/abs/2310.08560', note: '分层记忆与上下文管理' },
    rag: { label: 'Lewis et al., RAG (2020)', url: 'https://arxiv.org/abs/2005.11401', note: '检索增强生成的原始论文' },
    mcp: { label: 'Model Context Protocol - Introduction', url: 'https://modelcontextprotocol.io/docs/introduction', note: 'MCP 客户端/服务端/工具/资源规范' },
    owasp: { label: 'OWASP Top 10 for LLM Applications', url: 'https://owasp.org/www-project-top-10-for-large-language-model-applications/', note: '工具权限、提示注入与输出治理' },
    autogen: { label: 'Wu et al., AutoGen (2023)', url: 'https://arxiv.org/abs/2308.08155', note: '多 Agent 对话与交接机制' },
    bkt: { label: 'Corbett & Anderson, Knowledge Tracing (1994)', url: 'https://link.springer.com/article/10.1007/BF00992696', note: 'BKT 四参数模型来源' },
    dkt: { label: 'Piech et al., Deep Knowledge Tracing (2015)', url: 'https://arxiv.org/abs/1506.05908', note: '深度知识追踪对照方法' },
    sm2: { label: 'SuperMemo - SM-2 Algorithm', url: 'https://www.supermemo.com/en/blog/implementation-of-sm-2', note: '间隔重复调度基础算法' }
  };

  var knowledgePoints = [
    {
      id: 'python-api',
      name: 'Python 与 LLM API 调用',
      short: 'API 调用',
      desc: '掌握用 Python 发起一次带系统提示、对话历史与用户输入的模型请求，并理解 token 计量的含义。',
      deps: [],
      minutes: 60,
      difficulty: 2,
      objectives: ['构造 messages 数组', '区分 system / user / assistant 角色', '读取用量与返回内容'],
      materials: [{
        title: '对话消息结构与计量',
        content: '一次请求的核心是 messages 数组。system 消息设定行为边界，user 是当下输入，assistant 是历史回复。模型按 token 计费，token 不等同于字符数，中文通常一个字接近一个 token 或多个 token。响应中的 usage 给出 prompt_tokens 与 completion_tokens，是后续成本控制与上下文预算的基础。[1]',
        citations: [citations.openaiApi]
      }],
      diagnostic: [{
        id: 'd-python-api',
        prompt: '在 Chat Completions API 中，role="system" 的消息主要作用是什么？',
        options: ['承载用户当前这一轮输入', '设定模型行为、角色与约束', '存放工具执行结果', '开启流式输出'],
        answer: 1,
        explain: 'system 消息定义行为边界；工具结果通常是独立的 tool 角色消息，流式输出由 stream 参数控制。'
      }],
      verify: [{
        id: 'v-python-api-code',
        type: 'code',
        title: '构造 messages',
        prompt: '实现 buildMessages(system, history, user)：返回 [{role,content}, ...]，依次为 system、历史消息（保持原对象）、user；任一参数为空时跳过该条。',
        entry: 'buildMessages',
        starter: 'function buildMessages(system, history, user) {\n  // TODO: 返回消息数组\n  return [];\n}',
        solution: 'function buildMessages(system, history, user) {\n  var out = [];\n  if (system) out.push({role: "system", content: system});\n  if (Array.isArray(history)) out = out.concat(history);\n  if (user) out.push({role: "user", content: user});\n  return out;\n}',
        tests: [
          { name: '包含 system 与 user', input: ['你是助手', [], '你好'], expected: [{ role: 'system', content: '你是助手' }, { role: 'user', content: '你好' }] },
          { name: '保留历史顺序', input: ['S', [{ role: 'user', content: '旧' }, { role: 'assistant', content: '答' }], '新'], expected: [{ role: 'system', content: 'S' }, { role: 'user', content: '旧' }, { role: 'assistant', content: '答' }, { role: 'user', content: '新' }] },
          { name: '跳过空值', input: [null, [], ''], expected: [] }
        ]
      }]
    },
    {
      id: 'llm-core',
      name: 'LLM 核心概念',
      short: 'LLM 基础',
      desc: '理解 token、上下文窗口、采样参数与「概率生成」的本质，建立对模型能力边界的正确预期。',
      deps: [],
      minutes: 45,
      difficulty: 2,
      objectives: ['解释 token 与上下文窗口', '说明 temperature 的作用', '识别幻觉与截断风险'],
      materials: [{
        title: '概率生成与上下文预算',
        content: '模型按 token 序列预测下一个 token，输出是从分布中采样得到的。temperature 越高分布越平，随机性越强；越低越确定。上下文窗口同时容纳输入与输出，超长会被截断，因此长文档场景需要检索或摘要。模型输出是统计上合理而非事实保证，这就是幻觉的根源。[1][2]',
        citations: [citations.openaiApi, citations.cot]
      }],
      diagnostic: [{
        id: 'd-llm-core',
        prompt: '关于上下文窗口，以下哪项正确？',
        options: ['只限制用户输入长度', '输入与输出 token 共享同一上限', '等于模型的参数量', '与 temperature 完全相同'],
        answer: 1,
        explain: '输入与输出共享窗口；这就是为什么 RAG 与记忆压缩有意义。'
      }],
      verify: [{
        id: 'v-llm-core-explain',
        type: 'explain',
        title: '解释上下文与采样',
        prompt: '用你自己的话说明：为什么长对话会出现"忘记开头"，以及 temperature 调高会发生什么。',
        rubric: [
          { keyword: 'token', weight: 1, hint: '提到 token 或上下文窗口' },
          { keyword: '截断', weight: 1, hint: '提到截断或超出窗口' },
          { keyword: '采样', weight: 1, hint: '提到采样或概率分布' },
          { keyword: '随机', weight: 1, hint: '提到随机性或多样性' }
        ],
        sampleAnswer: '对话历史的 token 与输出共享上下文窗口，超出后被截断，所以早期信息丢失。temperature 提高使采样分布更平缓，输出更随机多样但事实稳定性下降。'
      }]
    },
    {
      id: 'prompting',
      name: '提示词工程与结构化输出',
      short: '提示词工程',
      desc: '用角色、示例、分隔符和输出格式约束把不稳定的自然语言任务变成可验证的接口。',
      deps: ['llm-core'],
      minutes: 75,
      difficulty: 3,
      objectives: ['设计角色与任务边界', '使用 few-shot 约束格式', '输出可解析的 JSON'],
      materials: [{
        title: '从自然语言到可解析接口',
        content: '好的提示包含：角色与边界、任务描述、输入标记、输出格式、少量示例、失败时的行为。少样本示例通过展示输入-输出对来隐式指定映射规则，对格式一致性尤其有效。[1] 结构化输出（JSON Schema）进一步把"格式正确"变成可自动校验的契约。',
        citations: [citations.cot, citations.openaiTools]
      }],
      diagnostic: [{
        id: 'd-prompting',
        prompt: '少样本提示（few-shot）最核心的作用是什么？',
        options: ['减少模型参数量', '通过示例约束任务模式与输出格式', '替代所有系统提示', '让模型自动调用工具'],
        answer: 1,
        explain: '示例描述的是"这类输入应产生这类输出"，比抽象规则更稳定。'
      }],
      verify: [{
        id: 'v-prompting-practical',
        type: 'practical',
        title: '写一个可验证的提示词',
        prompt: '为"从用户反馈中抽取情绪与问题类型"写一段提示词，并在下方清单逐项自检。',
        checklist: [
          { id: 'role', text: '写明角色与任务边界' },
          { id: 'format', text: '明确输出 JSON 字段与类型' },
          { id: 'example', text: '给出 1-3 个输入/输出示例' },
          { id: 'delimiter', text: '用分隔符包裹用户输入，防止注入' },
          { id: 'fallback', text: '说明信息不足时如何回答' }
        ]
      }]
    },
    {
      id: 'tool-calling',
      name: '工具调用与 Function Calling',
      short: '工具调用',
      desc: '让模型输出结构化的工具名与参数，由程序执行并把结果回灌，形成"模型决策、代码执行"的分工。',
      deps: ['python-api', 'prompting'],
      minutes: 90,
      difficulty: 4,
      objectives: ['定义工具 schema', '解析 tool_calls', '执行并回灌结果'],
      materials: [{
        title: '工具调用的边界',
        content: '模型只负责选择工具并生成参数 JSON，不会真的执行函数。执行方是你的代码，必须做参数校验与权限判断，再把结果以 tool 消息回灌。[1][2] 这是 Agent 安全的第一道闸门。',
        citations: [citations.openaiTools, citations.anthropicTools]
      }],
      diagnostic: [{
        id: 'd-tool-calling',
        prompt: 'Function Calling 中模型返回的是什么？',
        options: ['函数执行后的真实结果', '工具名与参数的结构化 JSON 请求', '一段必须人工复制的 Markdown', '数据库的连接字符串'],
        answer: 1,
        explain: '模型产出"意图"，执行权在应用侧；因此权限与校验不可省略。'
      }],
      verify: [{
        id: 'v-tool-calling-code',
        type: 'code',
        title: '实现工具路由',
        prompt: '实现 routeTool(query, tools)：tools 形如 [{name:"get_weather",keywords:["天气","气温"]}]。返回首个有关键词出现在 query 中的工具 name，否则返回 "none"。',
        entry: 'routeTool',
        starter: 'function routeTool(query, tools) {\n  // TODO\n  return "none";\n}',
        solution: 'function routeTool(query, tools) {\n  for (var i = 0; i < tools.length; i++) {\n    var ks = tools[i].keywords || [];\n    for (var j = 0; j < ks.length; j++) {\n      if (query.indexOf(ks[j]) !== -1) return tools[i].name;\n    }\n  }\n  return "none";\n}',
        tests: [
          { name: '命中天气', input: ['今天北京天气怎么样', [{ name: 'get_weather', keywords: ['天气', '气温'] }, { name: 'calc', keywords: ['计算', '乘以'] }]], expected: 'get_weather' },
          { name: '命中计算', input: ['帮我算一下 12 乘以 8', [{ name: 'get_weather', keywords: ['天气'] }, { name: 'calc', keywords: ['计算', '乘以'] }]], expected: 'calc' },
          { name: '无命中', input: ['你好呀', [{ name: 'calc', keywords: ['乘以'] }]], expected: 'none' }
        ]
      }]
    },
    {
      id: 'memory',
      name: '记忆系统与向量检索',
      short: '记忆系统',
      desc: '区分工作记忆与长期记忆，用嵌入向量与相似度检索实现"按需取回"而非全部塞进上下文。',
      deps: ['llm-core', 'python-api'],
      minutes: 90,
      difficulty: 4,
      objectives: ['设计短期/长期记忆分层', '计算余弦相似度', '按 top-k 取回片段'],
      materials: [{
        title: '分层记忆',
        content: '工作记忆是当前上下文，容量有限；长期记忆存在外部存储，通过 key 或语义向量取回。MemGPT 把上下文视为"内存"，用分页与递归摘要管理。[1] 向量检索的关键是把内容切成语义完整的块并计算余弦相似度。',
        citations: [citations.memb, citations.rag]
      }],
      diagnostic: [{
        id: 'd-memory',
        prompt: '向量数据库在 Agent 记忆中的作用是什么？',
        options: ['永久保存模型权重', '存储嵌入并支持语义相似度检索', '替代提示词', '加速 token 生成'],
        answer: 1,
        explain: '向量库负责"找回来"，不负责生成。'
      }],
      verify: [{
        id: 'v-memory-code',
        type: 'code',
        title: '余弦相似度 top-k',
        prompt: '实现 topKByCosine(query, docs, k)：docs 为 [{id,vec}]，按余弦相似度降序返回前 k 个 id。零向量相似度记为 0。',
        entry: 'topKByCosine',
        starter: 'function topKByCosine(query, docs, k) {\n  // TODO\n  return [];\n}',
        solution: 'function topKByCosine(query, docs, k) {\n  function cos(a, b) {\n    var dot = 0, na = 0, nb = 0;\n    for (var i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }\n    if (na === 0 || nb === 0) return 0;\n    return dot / (Math.sqrt(na) * Math.sqrt(nb));\n  }\n  return docs.map(function (d) { return { id: d.id, s: cos(query, d.vec) }; })\n    .sort(function (a, b) { return b.s - a.s; }).slice(0, k).map(function (x) { return x.id; });\n}',
        tests: [
          { name: '最相似在前', input: [[1, 0], [{ id: 'a', vec: [0, 1] }, { id: 'b', vec: [1, 0] }], 2], expected: ['b', 'a'] },
          { name: '只取 top1', input: [[1, 1], [{ id: 'a', vec: [1, 0] }, { id: 'b', vec: [1, 1] }], 1], expected: ['b'] }
        ]
      }]
    },
    {
      id: 'rag',
      name: 'RAG 与可信引用',
      short: 'RAG',
      desc: '把外部知识切块检索、重排并注入上下文，同时保留可溯源引用，让答案可被核查。',
      deps: ['memory', 'prompting'],
      minutes: 90,
      difficulty: 4,
      objectives: ['分块与元数据', '检索与重排', '答案带引用、无据则拒答'],
      materials: [{
        title: '检索、重排与溯源',
        content: 'RAG 原始工作把参数化记忆与非参数化检索结合。[1] 工程上分三步：切块并写入来源元数据；检索后重排去除噪声；生成时要求每个断言附块 ID，检索不到就明确拒答。可信引用的底线是"答案中的每个关键事实都能定位到原文片段"。',
        citations: [citations.rag, citations.openaiApi]
      }],
      diagnostic: [{
        id: 'd-rag',
        prompt: 'RAG 中"可信引用"的核心要求是什么？',
        options: ['引用越多越好', '关键断言可溯源到检索到的原文块', '只引用论文', '引用由模型自由编造'],
        answer: 1,
        explain: '引用必须指向真实存在的检索结果，否则会放大幻觉。'
      }],
      verify: [{
        id: 'v-rag-practical',
        type: 'practical',
        title: '搭建最小 RAG 闭环',
        prompt: '按清单完成一次可审计的检索增强问答设计，并逐项勾选。',
        checklist: [
          { id: 'chunk', text: '文档切块并保留 source/页码元数据' },
          { id: 'retrieve', text: '检索 top-k 并记录块 ID' },
          { id: 'rerank', text: '对结果做重排或阈值过滤' },
          { id: 'cite', text: '答案中标注使用的块 ID' },
          { id: 'abstain', text: '无相关块时明确说明不知道' }
        ]
      }]
    },
    {
      id: 'agent-loop',
      name: 'Agent 循环：ReAct 与规划执行',
      short: 'Agent 循环',
      desc: '把"思考-行动-观察"做成受控循环，理解终止条件、步数上限与失败恢复。',
      deps: ['tool-calling'],
      minutes: 105,
      difficulty: 5,
      objectives: ['解析 ReAct 步骤', '设计终止条件', '处理工具失败'],
      materials: [{
        title: '受控的推理-行动循环',
        content: 'ReAct 让模型在推理与工具调用之间交替，每一步都能用真实观察纠偏。[1] 但循环必须有硬约束：最大步数、单步超时、重复动作检测、失败重试上限，否则会陷入死循环或成本失控。',
        citations: [citations.react, citations.anthropicTools]
      }],
      diagnostic: [{
        id: 'd-agent-loop',
        prompt: 'ReAct 相比纯 Chain-of-Thought 的关键差异是什么？',
        options: ['完全不需要提示词', '推理之间穿插工具调用并观察真实结果', '只能处理数学题', '自动生成多 Agent'],
        answer: 1,
        explain: '外部观察是 ReAct 纠偏的来源。'
      }],
      verify: [{
        id: 'v-agent-loop-code',
        type: 'code',
        title: '解析 ReAct 步骤',
        prompt: '实现 parseReActStep(text)：从形如 "Thought: 需要查天气\\nAction: get_weather\\nAction Input: 北京" 的文本中抽取 {thought, action, actionInput}，缺失字段为空字符串。',
        entry: 'parseReActStep',
        starter: 'function parseReActStep(text) {\n  // TODO\n  return { thought: "", action: "", actionInput: "" };\n}',
        solution: 'function parseReActStep(text) {\n  var out = { thought: "", action: "", actionInput: "" };\n  var re = /(Thought|Action|Action Input):\\s*([^\\n]*)/g, m;\n  while ((m = re.exec(text)) !== null) {\n    if (m[1] === "Thought") out.thought = m[2].trim();\n    if (m[1] === "Action") out.action = m[2].trim();\n    if (m[1] === "Action Input") out.actionInput = m[2].trim();\n  }\n  return out;\n}',
        tests: [
          { name: '完整三段', input: ['Thought: 需要查天气\nAction: get_weather\nAction Input: 北京'], expected: { thought: '需要查天气', action: 'get_weather', actionInput: '北京' } },
          { name: '缺少输入', input: ['Thought: 再想想\nAction: search'], expected: { thought: '再想想', action: 'search', actionInput: '' } }
        ]
      }]
    },
    {
      id: 'mcp',
      name: 'MCP 协议与工具生态',
      short: 'MCP',
      desc: '理解模型应用与外部工具/数据源之间的标准化连接方式，以及工具、资源、提示三类能力。',
      deps: ['tool-calling'],
      minutes: 60,
      difficulty: 3,
      objectives: ['说明客户端/服务端角色', '区分工具与资源', '理解标准化带来的复用'],
      materials: [{
        title: '标准化连接层',
        content: 'MCP 定义了 host、client 与 server 之间的关系：server 暴露 tools（可执行）、resources（可读数据）与 prompts（可复用模板）。[1] 标准化让同一个工具服务被不同客户端复用，减少每个应用重复写适配器。',
        citations: [citations.mcp]
      }],
      diagnostic: [{
        id: 'd-mcp',
        prompt: 'MCP 主要解决什么问题？',
        options: ['提高模型推理速度', '标准化模型与外部工具/数据源的连接', '替代向量数据库', '压缩上下文窗口'],
        answer: 1,
        explain: '它是接口协议，不是模型或存储。'
      }],
      verify: [{
        id: 'v-mcp-explain',
        type: 'explain',
        title: '解释 MCP 的分层',
        prompt: '说明 host / client / server 的关系，以及 tools 与 resources 的区别。',
        rubric: [
          { keyword: 'client', weight: 1, hint: '提到客户端' },
          { keyword: 'server', weight: 1, hint: '提到服务端' },
          { keyword: '工具', weight: 1, hint: '提到 tools 可执行' },
          { keyword: '资源', weight: 1, hint: '提到 resources 可读数据' }
        ],
        sampleAnswer: 'Host 承载模型应用，通过 client（客户端）与 server（服务端）通信；server 暴露可执行的 tools（工具）与可读的 resources（资源）。工具会改变外部状态，资源只是提供上下文数据。'
      }]
    },
    {
      id: 'eval-observability',
      name: 'Agent 评测与可观测性',
      short: '评测与观测',
      desc: '用任务集、轨迹记录与多维指标评估 Agent，而不是只看最终答案是否"看起来对"。',
      deps: ['agent-loop'],
      minutes: 75,
      difficulty: 4,
      objectives: ['构建评测任务集', '记录工具轨迹', '统计通过率/延迟/成本'],
      materials: [{
        title: '轨迹级评测',
        content: 'Agent 的失败常发生在路径而非答案：错误工具、无效参数、死循环。因此要记录每一步的输入输出、token 与耗时，定义可自动判定的通过条件，并同时看通过率、平均步数、延迟与成本。[1]',
        citations: [citations.react, citations.mcp]
      }],
      diagnostic: [{
        id: 'd-eval',
        prompt: '为什么 Agent 评测不能只看最终答案正确率？',
        options: ['因为答案永远正确', '还要看工具轨迹、步数、延迟、成本与失败恢复', '因为模型无法生成答案', '因为正确率无法计算'],
        answer: 1,
        explain: '路径错误可能靠运气得到正确答案，但不可复现。'
      }],
      verify: [{
        id: 'v-eval-practical',
        type: 'practical',
        title: '设计一次评测',
        prompt: '为一个"查天气并给出穿衣建议"的 Agent 设计最小评测方案，并逐项勾选。',
        checklist: [
          { id: 'set', text: '准备至少 5 个覆盖正常与边界的任务' },
          { id: 'trace', text: '记录每步工具名、参数、结果与耗时' },
          { id: 'criteria', text: '定义可自动判定的通过条件' },
          { id: 'metrics', text: '统计通过率、平均步数与成本' },
          { id: 'failure', text: '归类失败原因（工具/规划/格式）' }
        ]
      }]
    },
    {
      id: 'safety-guardrails',
      name: '权限、安全与护栏',
      short: '安全护栏',
      desc: '对工具调用做最小权限、敏感操作确认与审计，防止提示注入变成真实破坏。',
      deps: ['tool-calling', 'eval-observability'],
      minutes: 60,
      difficulty: 4,
      objectives: ['最小权限', '敏感操作人工确认', '输入校验与审计日志'],
      materials: [{
        title: '把模型当不可信输入源',
        content: '模型输出可能被提示注入操纵，因此所有工具参数都要按不可信输入处理：白名单校验、路径与命令限制、金额与删除类操作人工确认、全量审计日志。OWASP LLM Top 10 系统整理了这些风险。[1]',
        citations: [citations.owasp]
      }],
      diagnostic: [{
        id: 'd-safety',
        prompt: '工具调用前最必要的权限控制是什么？',
        options: ['相信模型生成的参数', '最小权限 + 敏感操作人工确认', '只在提示词里写"不要犯错"', '关闭日志'],
        answer: 1,
        explain: '提示词是建议，代码里的权限检查才是约束。'
      }],
      verify: [{
        id: 'v-safety-explain',
        type: 'explain',
        title: '解释纵深防御',
        prompt: '为什么说"只靠系统提示要求模型别删库"是不够的？写出至少三层防御。',
        rubric: [
          { keyword: '最小权限', weight: 2, hint: '最小权限' },
          { keyword: '校验', weight: 1, hint: '参数校验/白名单' },
          { keyword: '确认', weight: 1, hint: '人工确认' },
          { keyword: '日志', weight: 1, hint: '审计日志' }
        ],
        sampleAnswer: '提示词只是软约束。还需要：工具最小权限、参数白名单校验、敏感操作人工确认、完整审计日志与可回滚机制。'
      }]
    },
    {
      id: 'multi-agent',
      name: '多 Agent 编排与交接',
      short: '多 Agent',
      desc: '在单 Agent 循环可靠之后，再引入角色分工、共享状态与交接协议，避免过度设计。',
      deps: ['agent-loop', 'memory'],
      minutes: 90,
      difficulty: 5,
      objectives: ['角色分工', '共享状态与交接', '冲突与终止条件'],
      materials: [{
        title: '什么时候才需要多个 Agent',
        content: '多 Agent 适合任务可清晰拆分且需要不同工具/权限的场景。AutoGen 用对话驱动 Agent 间协作与交接。[1] 代价是上下文重复、协调开销与失败归因困难，因此先验证单 Agent 上限再拆分。',
        citations: [citations.autogen, citations.react]
      }],
      diagnostic: [{
        id: 'd-multi-agent',
        prompt: '多 Agent 系统中的「交接(handoff)」指什么？',
        options: ['把模型换成另一个厂商', '把任务与控制权转给另一个 Agent', '重启服务', '删除历史对话'],
        answer: 1,
        explain: '交接需要携带上下文摘要与任务状态，否则信息断层。'
      }],
      verify: [{
        id: 'v-multi-agent-practical',
        type: 'practical',
        title: '设计一个交接协议',
        prompt: '为"调研 Agent → 写作 Agent"设计交接内容，并逐项勾选。',
        checklist: [
          { id: 'role', text: '两个 Agent 的职责边界清晰' },
          { id: 'state', text: '交接包含任务目标与已完成的子任务' },
          { id: 'evidence', text: '交接附带证据/来源而非只有结论' },
          { id: 'format', text: '定义固定的交接字段格式' },
          { id: 'stop', text: '定义冲突处理与整体终止条件' }
        ]
      }]
    }
  ];

  var defaults = {
    deadlineHours: 48,
    masteryThreshold: 0.75,
    masteredThreshold: 0.85,
    bkt: { pInit: 0.25, pTrans: 0.25, pSlip: 0.10, pGuess: 0.20, pForget: 0.04 },
    scheduler: { baseIntervalDays: 1, ease: 2.5, minEase: 1.3, maxIntervalDays: 60 }
  };

  global.SkillPathData = {
    citations: citations,
    knowledgePoints: knowledgePoints,
    defaults: defaults,
    getNode: function (id) {
      for (var i = 0; i < knowledgePoints.length; i++) {
        if (knowledgePoints[i].id === id) return knowledgePoints[i];
      }
      return null;
    },
    dependenciesOf: function (id) {
      var n = this.getNode(id);
      return n ? n.deps.slice() : [];
    },
    dependentsOf: function (id) {
      return knowledgePoints.filter(function (n) { return n.deps.indexOf(id) !== -1; }).map(function (n) { return n.id; });
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
