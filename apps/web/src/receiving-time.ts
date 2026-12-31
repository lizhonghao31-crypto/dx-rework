/** A warehouse backfill is a business date. Parsing it as UTC would display a fictitious 08:00. */
export function receivingTime(value:string,options?:Intl.DateTimeFormatOptions) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value
    : new Date(value).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai",...options});
}
