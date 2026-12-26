import { Show, createMemo } from "solid-js"
import alibabaIcon from "./icons/alibaba-color.svg"
import anthropicIcon from "./icons/anthropic.svg"
import azureIcon from "./icons/azure-color.svg"
import baaiIcon from "./icons/baai.svg"
import baichuanIcon from "./icons/baichuan-color.svg"
import bedrockIcon from "./icons/bedrock-color.svg"
import bytedanceIcon from "./icons/bytedance-color.svg"
import chatglmIcon from "./icons/chatglm-color.svg"
import claudeIcon from "./icons/claude-color.svg"
import cohereIcon from "./icons/cohere-color.svg"
import deepseekIcon from "./icons/deepseek-color.svg"
import doubaoIcon from "./icons/doubao-color.svg"
import fireworksIcon from "./icons/fireworks-color.svg"
import geminiIcon from "./icons/gemini-color.svg"
import gemmaIcon from "./icons/gemma-color.svg"
import copilotIcon from "./icons/githubcopilot.svg"
import googleIcon from "./icons/google-color.svg"
import grokIcon from "./icons/grok.svg"
import groqIcon from "./icons/groq.svg"
import huggingfaceIcon from "./icons/huggingface-color.svg"
import hunyuanIcon from "./icons/hunyuan-color.svg"
import internlmIcon from "./icons/internlm-color.svg"
import kimiIcon from "./icons/kimi-color.svg"
import lmstudioIcon from "./icons/lmstudio.svg"
import metaIcon from "./icons/meta-color.svg"
import minimaxIcon from "./icons/minimax-color.svg"
import mistralIcon from "./icons/mistral-color.svg"
import moonshotIcon from "./icons/moonshot.svg"
import nvidiaIcon from "./icons/nvidia-color.svg"
import ollamaIcon from "./icons/ollama.svg"
import openaiIcon from "./icons/openai.svg"
import openrouterIcon from "./icons/openrouter.svg"
import perplexityIcon from "./icons/perplexity-color.svg"
import qwenIcon from "./icons/qwen-color.svg"
import sparkIcon from "./icons/spark-color.svg"
import stepfunIcon from "./icons/stepfun-color.svg"
import togetherIcon from "./icons/together-color.svg"
import vercelIcon from "./icons/vercel.svg"
import wenxinIcon from "./icons/wenxin-color.svg"
import xaiIcon from "./icons/xai.svg"
import yiIcon from "./icons/yi-color.svg"
import zaiIcon from "./icons/zai.svg"
import zhipuIcon from "./icons/zhipu-color.svg"
import "./model-avatar.css"

export interface ModelBrandMatch {
  readonly id: string
  readonly label: string
  readonly icon?: string
  readonly accent: string
  readonly mono?: boolean
}

type BrandRule = {
  readonly id: string
  readonly label: string
  readonly icon: string
  readonly accent: string
  readonly mono?: boolean
  readonly pattern: RegExp
}

const MODEL_FAMILY_RULES: readonly BrandRule[] = [
  { id: "deepseek", label: "DeepSeek", icon: deepseekIcon, accent: "#4d6bfe", pattern: /deepseek/i },
  { id: "qwen", label: "Qwen", icon: qwenIcon, accent: "#615ced", pattern: /(?:^|[/:_.\-])(qwen|qwq|qvq|wan[\d.]*)/i },
  { id: "claude", label: "Claude", icon: claudeIcon, accent: "#d97757", pattern: /(?:claude|sonnet|opus|haiku)/i },
  { id: "gemini", label: "Gemini", icon: geminiIcon, accent: "#4285f4", pattern: /gemini/i },
  { id: "gemma", label: "Gemma", icon: gemmaIcon, accent: "#4285f4", pattern: /gemma/i },
  { id: "grok", label: "Grok", icon: grokIcon, accent: "#a855f7", mono: true, pattern: /grok/i },
  { id: "kimi", label: "Kimi", icon: kimiIcon, accent: "#0ea5e9", pattern: /\bkimi\b|kimi[-_]?k/i },
  { id: "glm", label: "GLM", icon: chatglmIcon, accent: "#2563eb", pattern: /(?:chatglm|glm[-_0-9.]|codegeex)/i },
  { id: "minimax", label: "MiniMax", icon: minimaxIcon, accent: "#f43f5e", pattern: /minimax|abab\d/i },
  { id: "llama", label: "Llama", icon: metaIcon, accent: "#0668e1", pattern: /(?:llama|codellama)/i },
  { id: "mistral", label: "Mistral", icon: mistralIcon, accent: "#ff7000", pattern: /(?:mistral|mixtral|codestral|devstral|pixtral|ministral|magistral)/i },
  { id: "openai", label: "OpenAI", icon: openaiIcon, accent: "#10a37f", mono: true, pattern: /(?:gpt|chatgpt|codex|\bo[134](?:-|$|mini|pro)|dall-e|whisper|tts-1|text-embedding)/i },
  { id: "cohere", label: "Cohere", icon: cohereIcon, accent: "#39594d", pattern: /(?:command[-_]?[ar]|c4ai-command|\baya\b|cohere)/i },
  { id: "perplexity", label: "Perplexity", icon: perplexityIcon, accent: "#20808d", pattern: /(?:sonar|perplexity)/i },
  { id: "nemotron", label: "NVIDIA", icon: nvidiaIcon, accent: "#76b900", pattern: /(?:nemotron|nvidia)/i },
  { id: "yi", label: "Yi", icon: yiIcon, accent: "#0ea5e9", pattern: /(?:^|[/:])yi[-_0-9]/i },
  { id: "doubao", label: "Doubao", icon: doubaoIcon, accent: "#3b82f6", pattern: /(?:doubao|seed[-_]?thinking)/i },
  { id: "stepfun", label: "StepFun", icon: stepfunIcon, accent: "#6366f1", pattern: /(?:^|[/:])step[-_0-9]|stepfun/i },
  { id: "hunyuan", label: "Hunyuan", icon: hunyuanIcon, accent: "#2563eb", pattern: /hunyuan/i },
  { id: "wenxin", label: "ERNIE", icon: wenxinIcon, accent: "#2563eb", pattern: /(?:ernie|wenxin)/i },
  { id: "spark", label: "Spark", icon: sparkIcon, accent: "#0ea5e9", pattern: /spark[-_]?[0-9]|iflytek/i },
  { id: "internlm", label: "InternLM", icon: internlmIcon, accent: "#3b82f6", pattern: /internlm|internvl/i },
  { id: "baichuan", label: "Baichuan", icon: baichuanIcon, accent: "#f97316", pattern: /baichuan/i },
  { id: "baai", label: "BAAI", icon: baaiIcon, accent: "#64748b", mono: true, pattern: /(?:^|[/:])bge[-_]/i },
  { id: "copilot", label: "Copilot", icon: copilotIcon, accent: "#6e40c9", mono: true, pattern: /copilot/i },
]

const PROVIDER_FALLBACK_RULES: readonly BrandRule[] = [
  { id: "anthropic", label: "Anthropic", icon: anthropicIcon, accent: "#d97757", mono: true, pattern: /anthropic/i },
  { id: "openai", label: "OpenAI", icon: openaiIcon, accent: "#10a37f", mono: true, pattern: /openai/i },
  { id: "google", label: "Google", icon: googleIcon, accent: "#4285f4", pattern: /google|vertex/i },
  { id: "xai", label: "xAI", icon: xaiIcon, accent: "#a855f7", mono: true, pattern: /\bxai\b|x\.ai/i },
  { id: "deepseek", label: "DeepSeek", icon: deepseekIcon, accent: "#4d6bfe", pattern: /deepseek/i },
  { id: "alibaba", label: "Qwen / Alibaba", icon: alibabaIcon, accent: "#615ced", pattern: /alibaba|dashscope|qwen/i },
  { id: "moonshot", label: "Moonshot", icon: moonshotIcon, accent: "#0ea5e9", mono: true, pattern: /moonshot/i },
  { id: "zhipu", label: "Zhipu AI", icon: zhipuIcon, accent: "#2563eb", pattern: /zhipu/i },
  { id: "zai", label: "Z.ai", icon: zaiIcon, accent: "#3b82f6", mono: true, pattern: /(?:^|[-._])z\.?ai/i },
  { id: "bytedance", label: "ByteDance", icon: bytedanceIcon, accent: "#3b82f6", pattern: /bytedance|ark|volcengine/i },
  { id: "mistral", label: "Mistral", icon: mistralIcon, accent: "#ff7000", pattern: /mistral/i },
  { id: "meta", label: "Meta", icon: metaIcon, accent: "#0668e1", pattern: /\bmeta\b/i },
  { id: "cohere", label: "Cohere", icon: cohereIcon, accent: "#39594d", pattern: /cohere/i },
  { id: "perplexity", label: "Perplexity", icon: perplexityIcon, accent: "#20808d", pattern: /perplexity/i },
  { id: "copilot", label: "GitHub Copilot", icon: copilotIcon, accent: "#6e40c9", mono: true, pattern: /copilot|github/i },
  { id: "ollama", label: "Ollama", icon: ollamaIcon, accent: "#71717a", mono: true, pattern: /ollama/i },
  { id: "lmstudio", label: "LM Studio", icon: lmstudioIcon, accent: "#10b981", mono: true, pattern: /lm[-_]?studio|llama[-_.]?cpp/i },
  { id: "huggingface", label: "HuggingFace", icon: huggingfaceIcon, accent: "#fbbf24", pattern: /huggingface|hf\.co/i },
  { id: "openrouter", label: "OpenRouter", icon: openrouterIcon, accent: "#6467f2", mono: true, pattern: /openrouter/i },
  { id: "groq", label: "Groq", icon: groqIcon, accent: "#f55036", mono: true, pattern: /\bgroq\b/i },
  { id: "together", label: "Together", icon: togetherIcon, accent: "#0ea5e9", pattern: /together/i },
  { id: "fireworks", label: "Fireworks", icon: fireworksIcon, accent: "#8b5cf6", pattern: /fireworks/i },
  { id: "bedrock", label: "AWS Bedrock", icon: bedrockIcon, accent: "#ff9900", pattern: /bedrock/i },
  { id: "azure", label: "Azure", icon: azureIcon, accent: "#0078d4", pattern: /azure/i },
  { id: "vercel", label: "Vercel AI", icon: vercelIcon, accent: "#71717a", mono: true, pattern: /vercel/i },
]

const FALLBACK_COLORS = ["#6366f1", "#0ea5e9", "#10b981", "#f59e0b", "#ec4899", "#8b5cf6"] as const

export function resolveModelBrand(modelID?: string, providerID?: string): ModelBrandMatch {
  const model = (modelID ?? "").trim()
  const provider = (providerID ?? "").trim()

  for (const rule of MODEL_FAMILY_RULES) {
    if (rule.pattern.test(model)) {
      return { id: rule.id, label: rule.label, icon: rule.icon, accent: rule.accent, mono: rule.mono }
    }
  }

  for (const rule of PROVIDER_FALLBACK_RULES) {
    if (rule.pattern.test(provider) || rule.pattern.test(model)) {
      return { id: rule.id, label: rule.label, icon: rule.icon, accent: rule.accent, mono: rule.mono }
    }
  }

  const label = model || provider || "AI"
  let hash = 0
  for (let i = 0; i < label.length; i++) {
    hash = ((hash << 5) - hash + label.charCodeAt(i)) | 0
  }
  return {
    id: "generic",
    label,
    accent: FALLBACK_COLORS[Math.abs(hash) % FALLBACK_COLORS.length] ?? "#6366f1",
  }
}

export function ModelAvatar(props: {
  readonly modelID?: string
  readonly providerID?: string
  readonly size?: number
  readonly class?: string
}) {
  const brand = createMemo(() => resolveModelBrand(props.modelID, props.providerID))
  const dim = () => props.size ?? 32
  const monogram = createMemo(() => {
    const clean = (props.modelID || props.providerID || "AI").replace(/^[^a-zA-Z0-9]+/, "")
    return clean.slice(0, 2).toUpperCase() || "AI"
  })

  return (
    <span
      data-component="model-avatar"
      data-brand={brand().id}
      data-mono={brand().mono ? "true" : undefined}
      class={props.class}
      style={{
        width: `${dim()}px`,
        height: `${dim()}px`,
        "--model-accent": brand().accent,
      }}
      role="img"
      aria-label={brand().label}
      title={`${brand().label}${props.modelID ? ` · ${props.modelID}` : ""}`}
    >
      <Show
        when={brand().icon}
        fallback={<span data-slot="model-avatar-monogram">{monogram()}</span>}
      >
        {(src) => <img src={src()} alt={brand().label} draggable={false} />}
      </Show>
    </span>
  )
}
