"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@pmt/ui";
import type { SiteLocation } from "@pmt/shared";

let mapsLoader: Promise<any> | undefined;
function loadMaps(key: string) {
  if (!mapsLoader)
    mapsLoader = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly`;
      script.async = true;
      script.onload = () => resolve((window as any).google.maps);
      script.onerror = () => {
        script.remove();
        mapsLoader = undefined;
        reject(
          new Error(
            "Google Maps could not load. Enter coordinates or try again later.",
          ),
        );
      };
      document.head.appendChild(script);
    });
  return mapsLoader;
}

export default function ProjectLocationPicker({
  value,
  onChange,
  disabled,
}: {
  value: SiteLocation | null;
  onChange: (point: SiteLocation | null) => void;
  disabled: boolean;
}) {
  const mapElement = useRef<HTMLDivElement>(null);
  const searchElement = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const markerRef = useRef<any>(null);
  const changeRef = useRef(onChange);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [latitude, setLatitude] = useState(value ? String(value.latitude) : "");
  const [longitude, setLongitude] = useState(
    value ? String(value.longitude) : "",
  );
  changeRef.current = (point) => {
    setLatitude(point ? String(point.latitude) : "");
    setLongitude(point ? String(point.longitude) : "");
    onChange(point);
  };
  const key = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;

  useEffect(() => {
    if (!key) return;
    let active = true;
    let listener: any;
    let autocomplete: any;
    void loadMaps(key)
      .then(async (maps) => {
        const [
          { Map },
          { AdvancedMarkerElement },
          { PlaceAutocompleteElement },
        ] = await Promise.all([
          maps.importLibrary("maps"),
          maps.importLibrary("marker"),
          maps.importLibrary("places"),
        ]);
        if (!active || !mapElement.current || !searchElement.current) return;
        const map = new Map(mapElement.current, {
          center: { lat: 20.5937, lng: 78.9629 },
          zoom: 5,
          mapId: "DEMO_MAP_ID",
          streetViewControl: false,
          mapTypeControl: false,
        });
        mapRef.current = map;
        markerRef.current = new AdvancedMarkerElement({ title: "Client site" });
        setReady(true);
        listener = map.addListener("click", (event: any) => {
          if (event.latLng && !disabledRef.current)
            changeRef.current({
              latitude: event.latLng.lat(),
              longitude: event.latLng.lng(),
            });
        });
        autocomplete = new PlaceAutocompleteElement();
        autocomplete.setAttribute(
          "aria-label",
          "Search client site in Google Maps",
        );
        searchElement.current.appendChild(autocomplete);
        autocomplete.addEventListener("gmp-select", async (event: any) => {
          try {
            const place = event.placePrediction.toPlace();
            await place.fetchFields({ fields: ["location"] });
            if (!active || disabledRef.current || !place.location) return;
            changeRef.current({
              latitude: place.location.lat(),
              longitude: place.location.lng(),
            });
            map.setZoom(18);
          } catch {
            if (active)
              setError(
                "Place search failed. Click the map or enter coordinates.",
              );
          }
        });
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
      listener?.remove();
      autocomplete?.remove();
      if (markerRef.current) markerRef.current.map = null;
      mapRef.current = null;
    };
  }, [key]);

  useEffect(() => {
    if (!markerRef.current) return;
    markerRef.current.map = value ? mapRef.current : null;
    if (value) {
      const position = { lat: value.latitude, lng: value.longitude };
      markerRef.current.position = position;
      mapRef.current?.panTo(position);
    }
  }, [value, ready]);

  function coordinates(lat: string, lng: string) {
    setLatitude(lat);
    setLongitude(lng);
    const valid =
      lat.trim() !== "" &&
      lng.trim() !== "" &&
      Number.isFinite(Number(lat)) &&
      Number.isFinite(Number(lng)) &&
      Math.abs(Number(lat)) <= 90 &&
      Math.abs(Number(lng)) <= 180;
    onChange(valid ? { latitude: Number(lat), longitude: Number(lng) } : null);
  }

  return (
    <fieldset disabled={disabled} className="project-location-picker">
      <legend>Client site location (optional)</legend>
      <p className="muted">
        Search for the client site, then click its exact position on the map.
        Attendance GPS is compared with a 100 m site radius.
      </p>
      {key ? (
        <>
          <div ref={searchElement} />
          <div
            ref={mapElement}
            style={{ height: 280, width: "100%", marginTop: 12 }}
            aria-label="Select client site on Google Maps"
          />
        </>
      ) : (
        <p className="muted">
          Open Google Maps, right-click the exact site to copy its coordinates,
          then enter them below.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="form-grid">
        <label>
          Latitude
          <input
            type="number"
            min={-90}
            max={90}
            step="any"
            value={latitude}
            required={longitude !== ""}
            onChange={(e) => coordinates(e.target.value, longitude)}
          />
        </label>
        <label>
          Longitude
          <input
            type="number"
            min={-180}
            max={180}
            step="any"
            value={longitude}
            required={latitude !== ""}
            onChange={(e) => coordinates(latitude, e.target.value)}
          />
        </label>
      </div>
      <a
        href={
          value
            ? `https://www.google.com/maps/search/?api=1&query=${value.latitude},${value.longitude}`
            : "https://www.google.com/maps"
        }
        target="_blank"
        rel="noopener noreferrer"
      >
        Open Google Maps
      </a>
      {(latitude || longitude) && (
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setLatitude("");
            setLongitude("");
            onChange(null);
          }}
        >
          Clear location
        </Button>
      )}
    </fieldset>
  );
}
