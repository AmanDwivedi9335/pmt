import type { verifySiteLocation } from "@pmt/shared";

export type AttendancePoint = {
  latitude: number;
  longitude: number;
  accuracy: number;
  verification?: ReturnType<typeof verifySiteLocation>;
};

export default function SiteVerification({
  point,
}: {
  point: AttendancePoint;
}) {
  const verification = point.verification;
  const labels = {
    WITHIN_SITE: "Within site radius",
    OUTSIDE_SITE: "Outside site radius",
    UNCERTAIN: "GPS accuracy overlaps site boundary — review needed",
    UNCONFIGURED: "Project site location not set",
  };
  return (
    <small>
      {verification
        ? labels[verification.status]
        : "Location comparison unavailable for this visit"}
      {verification && "distanceMeters" in verification && (
        <>
          {" · "}
          {verification.distanceMeters} m from site ·{" "}
          {verification.radiusMeters} m radius
        </>
      )}
      {" · "}
      <a
        target="_blank"
        rel="noopener noreferrer"
        href={`https://www.google.com/maps/search/?api=1&query=${point.latitude},${point.longitude}`}
      >
        View recorded location
      </a>
      {verification?.site && (
        <>
          {" · "}
          <a
            target="_blank"
            rel="noopener noreferrer"
            href={`https://www.google.com/maps/search/?api=1&query=${verification.site.latitude},${verification.site.longitude}`}
          >
            View client site
          </a>
        </>
      )}
    </small>
  );
}
