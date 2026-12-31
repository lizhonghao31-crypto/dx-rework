import { Button } from "@astryxdesign/core/Button";
import { useRef } from "react";
import { designerAstryxCss } from "./designer-astryx.js";

/** The original uploaders keep selected files and previews across picks.
 * Reset the file input so a removed file can be selected again. */
export function ReceiptImagePicker({label, count, limit, disabled, accept, onPick, replace = false}: {
  label: string; count: number; limit: number; disabled: boolean;
  accept: string; onPick(files: FileList): void; replace?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const full = !replace && count >= limit;
  const action = full ? "已达上限" : !count ? "选择图片" : replace ? "重新选择" : "继续选择";
  return <div className="dx-designer-astryx" lang="zh-CN">
    <style>{designerAstryxCss}</style>
    <strong>{label}</strong>
    <div className="pattern-actions">
      <input ref={input} type="file" hidden aria-label={label} accept={accept} multiple disabled={disabled || full}
        onChange={event => {
          const files = event.currentTarget.files;
          if (files?.length) onPick(files);
          event.currentTarget.value = "";
        }}/>
      <Button type="button" size="lg" label={action} isDisabled={disabled || full} onClick={() => input.current?.click()}/>
      <span role="status">已选 {count}/{limit} 张</span>
    </div>
  </div>;
}
