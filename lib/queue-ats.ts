/**
 * ATS filter for the Live Queue: each entry is matched against job_url in
 * Postgres (case-insensitive substring), so filtering stays server-side and
 * paginated. "other" = none of the known hosts.
 */
export const QUEUE_ATS: { id: string; label: string; hosts: string[] }[] = [
  { id: "ashby", label: "Ashby", hosts: ["ashbyhq.com"] },
  { id: "greenhouse", label: "Greenhouse", hosts: ["greenhouse.io"] },
  { id: "lever", label: "Lever", hosts: ["lever.co"] },
  { id: "workday", label: "Workday", hosts: ["myworkdayjobs.com", "workday.com"] },
  { id: "smartrecruiters", label: "SmartRecruiters", hosts: ["smartrecruiters.com"] },
  { id: "workable", label: "Workable", hosts: ["workable.com"] },
  { id: "jobvite", label: "Jobvite", hosts: ["jobvite.com"] },
  { id: "icims", label: "iCIMS", hosts: ["icims.com"] },
  { id: "bamboohr", label: "BambooHR", hosts: ["bamboohr.com"] },
  { id: "recruitee", label: "Recruitee", hosts: ["recruitee.com"] },
  { id: "teamtailor", label: "Teamtailor", hosts: ["teamtailor.com"] },
  { id: "rippling", label: "Rippling", hosts: ["rippling.com"] },
  { id: "taleo", label: "Taleo", hosts: ["taleo.net"] },
  { id: "successfactors", label: "SuccessFactors", hosts: ["successfactors"] },
  { id: "oracle", label: "Oracle Cloud", hosts: ["oraclecloud.com"] },
  { id: "linkedin", label: "LinkedIn", hosts: ["linkedin.com"] },
]
