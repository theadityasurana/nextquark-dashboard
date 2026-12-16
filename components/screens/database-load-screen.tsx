"use client"

import { useState } from "react"
import { PageHeader, Segmented } from "@/components/ui/dashboard"
import { InfoTip } from "@/components/info-tip"
import { LoadPanel } from "@/components/load-panel"
import { ActionLog, JobsSection, LoadShedProvider, LoadStatusStrip, ProtectionSection, SaveBar, useLoadShed } from "@/components/load-shed-controls"

type Section = "where" | "now" | "history" | "protection" | "jobs"

const SECTIONS: { value: Section; label: string; blurb: string }[] = [
  { value: "where", label: "Where the load is", blurb: "What is using the database, and who is asking, over the last hour, 6 hours or day." },
  { value: "now", label: "Right now", blurb: "What the database is doing this very second: who holds connections and which queries are running." },
  { value: "history", label: "History", blurb: "How full the database has been over time, and every time protection stepped in." },
  { value: "protection", label: "Protection", blurb: "The main switch, a manual override, and the levels at which protection steps in." },
  { value: "jobs", label: "Each job", blurb: "Control every background job on its own: let it follow the database, always run it, or always pause it." },
]

function Body() {
  const { status } = useLoadShed()
  const [section, setSection] = useState<Section>("where")
  const current = SECTIONS.find((s) => s.value === section)!
  return (
    <div className="flex max-w-4xl flex-col gap-5">
      <PageHeader
        title="Database"
        description="Is the database under strain, what is causing it, and what protects it. Click any (i) icon for an explanation in plain words."
      />
      <LoadStatusStrip />
      <div className="flex flex-col gap-2">
        <div className="overflow-x-auto"><Segmented value={section} onChange={setSection} options={SECTIONS.map((s) => ({ value: s.value, label: s.label }))} /></div>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">{current.blurb}
          <InfoTip title="How this page is organised">
            <p>The bar at the top is always visible: it says whether protection is on and how full the database is.</p>
            <p><b>Where the load is</b>, <b>Right now</b> and <b>History</b> are for looking. <b>Protection</b> and <b>Each job</b> are for changing things.</p>
            <p>Changes are not applied until you press <b>Save changes</b> at the bottom.</p>
          </InfoTip>
        </p>
      </div>

      {section === "where" && <LoadPanel variant="full" shed={status} show={["stats", "where", "timeline"]} hideTitle />}
      {section === "now" && <LoadPanel variant="full" shed={status} show={["now", "queries"]} hideTitle />}
      {section === "history" && (
        <>
          <LoadPanel variant="full" shed={status} show={["pressure"]} hideTitle />
          <ActionLog />
        </>
      )}
      {section === "protection" && <ProtectionSection />}
      {section === "jobs" && <JobsSection />}
      <SaveBar />
    </div>
  )
}

export function DatabaseLoadScreen() {
  return <LoadShedProvider><Body /></LoadShedProvider>
}
