// Declarations isolated from fixed Release 1faf2a03; no business runtime or data.
import { z } from 'zod';

export const QuotationDecimalSchema=z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,6})?$/,'请输入最多六位小数的非负数字');
