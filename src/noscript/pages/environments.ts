import {
  environmentsPage,
  formatRooted,
  deviceRows,
  devices,
  pcSpecRows,
  pcs,
  phones,
} from "../../data/environments.ts"
import { escapeHtml } from "../html.ts"
import type { NoscriptRenderer } from "../types.ts"

export function renderEnvironmentsBody(): string {
  const specList = <T>(
    rows: { label: string; key: keyof T }[],
    values: T,
  ): string =>
    `<dl class="info-list">
${rows
  .filter((row) => values[row.key])
  .map(
    (row) =>
      `<dt>${escapeHtml(row.label)}</dt><dd>${escapeHtml(String(values[row.key]))}</dd>`,
  )
  .join("\n")}
</dl>`

  const pcList = pcs
    .map(
      (pc) => `<h3>${escapeHtml(pc.name)}</h3>
${specList(pcSpecRows, pc)}`,
    )
    .join("\n")

  const sections = `<section>
<h2>PCs</h2>
${pcList}
</section>
<div class="ns-divider"></div>
<section>
<h2>Devices</h2>
${specList(deviceRows, devices)}
</section>
<div class="ns-divider"></div>`

  const phoneRows = phones
    .map(
      (phone) => `<tr>
<td>${escapeHtml(phone.name)}</td>
<td>${escapeHtml(phone.os)}</td>
<td>${escapeHtml(formatRooted(phone.rooted))}</td>
</tr>`,
    )
    .join("\n")

  return `<section class="noscript-card">
<h1>${escapeHtml(environmentsPage.title)}</h1>
<p class="subtitle">${escapeHtml(environmentsPage.subtitle)}</p>
<div class="ns-divider"></div>
${sections}
<section>
<h2>Phones</h2>
<div class="table-wrap">
<table>
<thead><tr><th scope="col">Name</th><th scope="col">OS</th><th scope="col">Rooted</th></tr></thead>
<tbody>
${phoneRows}
</tbody>
</table>
</div>
</section>
</section>`
}

export const render: NoscriptRenderer = async () => ({
  body: renderEnvironmentsBody(),
})
