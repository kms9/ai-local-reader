import React, { useState } from "react";
import { Check, Download, HardDrive, Play, Sliders, Trash2, Volume2 } from "lucide-react";
import type {
  EphemeralCacheStats,
  SanitizationPolicy,
  VoiceModelInfo
} from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";
import { formatBytes } from "../utils/speech-driver";

interface SettingsScreenProps {
  voiceModels: VoiceModelInfo[];
  activeModelId: string;
  activeVoiceId: number;
  policy: SanitizationPolicy;
  cacheStats: EphemeralCacheStats;
  useBrowserSpeech: boolean;
  palette: ThemePalette;
  onSelectModel: (modelId: string) => void;
  onSelectVoice: (voiceId: number) => void;
  onPreviewTest: (text: string) => void;
  onUpdatePolicy: (partial: Partial<SanitizationPolicy>) => void;
  onSetCacheLimitMb: (mb: number) => void;
  onClearEphemeralCache: () => void;
  onToggleBrowserSpeech: (enabled: boolean) => void;
}

export function SettingsScreen({
  voiceModels,
  activeModelId,
  activeVoiceId,
  policy,
  cacheStats,
  useBrowserSpeech,
  palette,
  onSelectModel,
  onSelectVoice,
  onPreviewTest,
  onUpdatePolicy,
  onSetCacheLimitMb,
  onClearEphemeralCache,
  onToggleBrowserSpeech
}: SettingsScreenProps) {
  const [sampleText, setSampleText] = useState(
    "Agent Runtime 通过 Skills/Tools 把推理意图 → 实际动作。This is a v2.0.3 test."
  );

  const activeModel = voiceModels.find((m) => m.id === activeModelId) ?? voiceModels[0];
  const currentLimitMb = Math.round(cacheStats.ephemeralLimitBytes / (1024 * 1024));
  const cachePct = Math.min(100, Math.round((cacheStats.ephemeralCacheBytes / Math.max(1, cacheStats.ephemeralLimitBytes)) * 100));

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", background: palette.bg }}>
      <div style={{ padding: "14px 16px 10px" }}>
        <div style={{ fontSize: 22, fontWeight: 700, color: palette.textPrimary }}>设置与语音</div>
      </div>

      <div className="scroll-area" style={{ padding: "0 16px 24px", display: "flex", flexDirection: "column", gap: 16 }}>
        {/* 1. Voice Model Management (Fixed copy, NO synthesis speed slider!) */}
        <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: palette.textSecondary, display: "flex", alignItems: "center", gap: 6 }}>
              <Volume2 size={15} color={palette.accent} /> 离线语音模型管理
            </span>
            <span style={{ fontSize: 11, color: palette.textMuted }}>倍速请在播放器调节</span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {voiceModels.map((model) => {
              const selected = model.id === activeModelId;
              return (
                <div
                  key={model.id}
                  onClick={() => onSelectModel(model.id)}
                  style={{
                    background: palette.surface,
                    border: `1.5px solid ${selected ? palette.accent : palette.border}`,
                    borderRadius: 14,
                    padding: "11px 12px",
                    cursor: "pointer"
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 14, fontWeight: 700, color: palette.textPrimary }}>{model.name}</span>
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 600,
                          padding: "2px 7px",
                          borderRadius: 99,
                          background: model.recommended ? palette.accentSoft : palette.surfaceMuted,
                          color: model.recommended ? palette.accent : palette.textSecondary
                        }}
                      >
                        {model.badge}
                      </span>
                    </div>
                    {model.status === "ready" ? (
                      <span style={{ fontSize: 11.5, color: selected ? palette.accent : palette.textMuted, fontWeight: 600, display: "flex", alignItems: "center", gap: 3 }}>
                        {selected && <Check size={13} />} {selected ? "已启用" : model.sizeLabel}
                      </span>
                    ) : model.status === "downloading" ? (
                      <span style={{ fontSize: 11.5, color: palette.accent, fontWeight: 600 }}>
                        下载中 {model.downloadProgress}%
                      </span>
                    ) : (
                      <span style={{ fontSize: 11.5, color: palette.accent, fontWeight: 600, display: "flex", alignItems: "center", gap: 3 }}>
                        <Download size={12} /> {model.sizeLabel}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 12, color: palette.textSecondary, marginTop: 4, lineHeight: 1.5 }}>
                    {model.description}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Voice Selector + Live Test Box */}
          {activeModel && (
            <div
              style={{
                background: palette.surface,
                border: `1px solid ${palette.border}`,
                borderRadius: 14,
                padding: 12,
                display: "flex",
                flexDirection: "column",
                gap: 10
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <span style={{ fontSize: 12.5, fontWeight: 600, color: palette.textPrimary }}>当前音色</span>
                <select
                  value={activeVoiceId}
                  onChange={(e) => onSelectVoice(Number(e.target.value))}
                  style={{
                    flex: 1,
                    maxWidth: 210,
                    padding: "6px 8px",
                    borderRadius: 9,
                    border: `1px solid ${palette.border}`,
                    background: palette.bg,
                    fontSize: 12.5
                  }}
                >
                  {activeModel.voices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: "flex", gap: 6 }}>
                <input
                  value={sampleText}
                  onChange={(e) => setSampleText(e.target.value)}
                  style={{
                    flex: 1,
                    padding: "8px 10px",
                    borderRadius: 10,
                    border: `1px solid ${palette.border}`,
                    background: palette.bg,
                    fontSize: 12.5
                  }}
                />
                <button
                  onClick={() => onPreviewTest(sampleText)}
                  style={{
                    padding: "0 12px",
                    borderRadius: 10,
                    background: palette.accent,
                    color: "#fff",
                    fontSize: 12.5,
                    fontWeight: 600,
                    display: "flex",
                    alignItems: "center",
                    gap: 4,
                    flexShrink: 0
                  }}
                >
                  <Play size={13} /> 试听
                </button>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: palette.textMuted }}>
                <span>动态采样率：{activeModel.sampleRate} Hz</span>
                <label style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={useBrowserSpeech}
                    onChange={(e) => onToggleBrowserSpeech(e.target.checked)}
                  />
                  预览启用浏览器发声
                </label>
              </div>
            </div>
          )}
        </section>

        {/* 2. Sanitization & Reading Policy Switches */}
        <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span style={{ fontSize: 13, fontWeight: 700, color: palette.textSecondary, display: "flex", alignItems: "center", gap: 6 }}>
            <Sliders size={15} color={palette.accent} /> 朗读清洗与交互策略
          </span>
          <div
            style={{
              background: palette.surface,
              border: `1px solid ${palette.border}`,
              borderRadius: 14,
              padding: "6px 12px",
              display: "flex",
              flexDirection: "column"
            }}
          >
            {[
              {
                label: "拆分技术斜杠（如 Skills/Tools）",
                sub: "避免离线 TTS 吞掉斜杠连接的英文词",
                checked: policy.splitTechnicalSlash,
                onChange: (v: boolean) => onUpdatePolicy({ splitTechnicalSlash: v })
              },
              {
                label: "表格转为自然语言按行朗读",
                sub: "关闭则朗读「此处略过一张表格」",
                checked: policy.speakTablesAsNaturalLanguage,
                onChange: (v: boolean) => onUpdatePolicy({ speakTablesAsNaturalLanguage: v })
              },
              {
                label: "代码块朗读提示语",
                sub: "开启后播报「此处略过一段代码」",
                checked: policy.speakCodePlaceholder,
                onChange: (v: boolean) => onUpdatePolicy({ speakCodePlaceholder: v })
              },
              {
                label: "单击段落立即跳转朗读",
                sub: "关闭则改为双击段落跳转，防止滑动误触",
                checked: policy.tapParagraphToPlay === "single",
                onChange: (v: boolean) => onUpdatePolicy({ tapParagraphToPlay: v ? "single" : "longpress" })
              }
            ].map((row, idx) => (
              <label
                key={row.label}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  padding: "10px 0",
                  borderTop: idx === 0 ? "none" : `1px solid ${palette.border}`,
                  cursor: "pointer"
                }}
              >
                <div>
                  <div style={{ fontSize: 13.5, fontWeight: 500, color: palette.textPrimary }}>{row.label}</div>
                  <div style={{ fontSize: 11.5, color: palette.textMuted, marginTop: 2 }}>{row.sub}</div>
                </div>
                <input
                  type="checkbox"
                  checked={row.checked}
                  onChange={(e) => row.onChange(e.target.checked)}
                  style={{ width: 17, height: 17, accentColor: palette.accent, flexShrink: 0 }}
                />
              </label>
            ))}
          </div>
        </section>

        {/* 3. Storage & Ephemeral LRU Cache (ADR-002 Strategy C: 3 Clean Buckets!) */}
        <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span style={{ fontSize: 13, fontWeight: 700, color: palette.textSecondary, display: "flex", alignItems: "center", gap: 6 }}>
            <HardDrive size={15} color={palette.accent} /> 存储与临时朗读缓存
          </span>
          <div
            style={{
              background: palette.surface,
              border: `1px solid ${palette.border}`,
              borderRadius: 14,
              padding: 12,
              display: "flex",
              flexDirection: "column",
              gap: 10
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
              <span style={{ fontWeight: 600, color: palette.textPrimary }}>临时朗读缓存（LRU 自动淘汰）</span>
              <span style={{ color: palette.textSecondary }}>
                {formatBytes(cacheStats.ephemeralCacheBytes)} / {currentLimitMb} MB
              </span>
            </div>
            <div style={{ height: 6, borderRadius: 99, background: palette.surfaceMuted, overflow: "hidden" }}>
              <div style={{ height: "100%", width: `${cachePct}%`, background: palette.accent }} />
            </div>

            <div style={{ display: "flex", gap: 6 }}>
              {[100, 150, 200, 500].map((mb) => {
                const active = currentLimitMb === mb;
                return (
                  <button
                    key={mb}
                    onClick={() => onSetCacheLimitMb(mb)}
                    style={{
                      flex: 1,
                      padding: "5px 0",
                      borderRadius: 8,
                      fontSize: 11.5,
                      fontWeight: 600,
                      background: active ? palette.accentSoft : palette.bg,
                      color: active ? palette.accent : palette.textSecondary,
                      border: `1px solid ${active ? palette.accent : palette.border}`
                    }}
                  >
                    {mb} MB
                  </button>
                );
              })}
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12, color: palette.textSecondary, paddingTop: 4 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>本地语音模型文件</span>
                <span>{formatBytes(cacheStats.modelsBytes)}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>外部导入音频（受保护 · 永不自动清理）</span>
                <span>{formatBytes(cacheStats.protectedAudioBytes)}</span>
              </div>
            </div>

            <button
              onClick={onClearEphemeralCache}
              style={{
                padding: "9px 12px",
                borderRadius: 10,
                background: palette.surfaceMuted,
                color: palette.textPrimary,
                fontSize: 12.5,
                fontWeight: 600,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 6
              }}
            >
              <Trash2 size={14} /> 一键清空临时缓存（绝不删原文与导入音频）
            </button>
          </div>
        </section>

        {/* 4. Compliance & About */}
        <section
          style={{
            background: palette.surface,
            border: `1px solid ${palette.border}`,
            borderRadius: 14,
            padding: 12,
            display: "flex",
            alignItems: "center",
            gap: 10
          }}
        >
          <img
            src="/favicon.svg"
            alt="Local AI Reader"
            width={36}
            height={36}
            style={{ borderRadius: 9, flexShrink: 0 }}
          />
          <div style={{ fontSize: 12, lineHeight: 1.55, color: palette.textSecondary }}>
            <div style={{ fontWeight: 700, color: palette.textPrimary }}>Local AI Reader · V0.1 交互原型</div>
            纯本地离线架构 · 路线 B（TS 共享领域层 + Expo/RN + Media3）。核心依赖遵循 Apache-2.0 / MIT / SIL OFL 1.1。
          </div>
        </section>
      </div>
    </div>
  );
}
