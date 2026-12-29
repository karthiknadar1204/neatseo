export function websitePreference(userId: string) {
  return "neatseo_site_" + encodeURIComponent(userId);
}
