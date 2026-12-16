import { useEffect, useState } from "react";
import { api } from "@/lib/api";

export type OrganizationDetails = {
  name: string;
  url: string;
  email: string;
  phone: string;
  hours: string;
  address: string;
  gst: string;
  timezone: string;
  about: string;
};

export const defaultOrganization: OrganizationDetails = {
  name: "Axon Med Academy",
  url: "axon.academy",
  email: "hello@axon.academy",
  phone: "+91 98765 43210",
  hours: "Monday - Saturday, 9 AM to 8 PM",
  address: "Plot 21, Medical Campus, Hosur Road, Bengaluru - 560001",
  gst: "29AABCM1234C1ZK",
  timezone: "Asia/Kolkata",
  about: "India's most trusted paramedical training academy.",
};

export function normalizeOrganization(raw: Partial<OrganizationDetails> = {}): OrganizationDetails {
  return {
    ...defaultOrganization,
    ...Object.fromEntries(
      Object.entries(raw).filter(([, value]) => value !== undefined && value !== null && value !== "")
    ),
  };
}

let cachedOrg: OrganizationDetails | null = null;
let cachedOrgTs = 0;
let inFlightOrgPromise: Promise<OrganizationDetails> | null = null;
const ORG_CACHE_TTL_MS = 5 * 60 * 1000;

async function fetchOrganizationOnce(): Promise<OrganizationDetails> {
  if (cachedOrg && Date.now() - cachedOrgTs < ORG_CACHE_TTL_MS) {
    return cachedOrg;
  }
  if (inFlightOrgPromise) return inFlightOrgPromise;
  inFlightOrgPromise = api.get("/public/contact-details")
    .then((res) => {
      if (res.success && res.contactDetails) {
        cachedOrg = normalizeOrganization(res.contactDetails);
        cachedOrgTs = Date.now();
        return cachedOrg;
      }
      return cachedOrg || defaultOrganization;
    })
    .catch((err) => {
      console.error("Failed to load organization details:", err);
      return cachedOrg || defaultOrganization;
    })
    .finally(() => {
      inFlightOrgPromise = null;
    });
  return inFlightOrgPromise;
}

export function useOrganizationDetails() {
  const [organization, setOrganization] = useState<OrganizationDetails>(cachedOrg || defaultOrganization);

  useEffect(() => {
    let mounted = true;
    fetchOrganizationOnce().then((org) => {
      if (mounted) setOrganization(org);
    });
    return () => {
      mounted = false;
    };
  }, []);

  return organization;
}
