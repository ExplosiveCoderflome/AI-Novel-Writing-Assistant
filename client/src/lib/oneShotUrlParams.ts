import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

export type SearchTarget = {
  pathname: string;
  search: string;
  hash: string;
};

export type OneShotFlagOptions = {
  enabled?: boolean;
};

export function buildReplacedSearchTarget(
  location: { pathname: string; hash?: string },
  searchParams: URLSearchParams,
  removeKeys: readonly string[],
): SearchTarget {
  const next = new URLSearchParams(searchParams);
  for (const key of removeKeys) next.delete(key);
  const search = next.toString();
  return {
    pathname: location.pathname,
    search: search ? `?${search}` : "",
    hash: location.hash ?? "",
  };
}

export function replaceSearchParamsKeepingHash(
  navigate: (to: SearchTarget, options: { replace: true; state?: unknown }) => void,
  location: { pathname: string; hash?: string; state?: unknown },
  searchParams: URLSearchParams,
  removeKeys: readonly string[],
): void {
  navigate(
    buildReplacedSearchTarget(location, searchParams, removeKeys),
    location.state != null ? { replace: true, state: location.state } : { replace: true },
  );
}

export function useOneShotSearchParamFlag(
  searchParams: URLSearchParams,
  key: string,
  value: string,
  options?: OneShotFlagOptions,
): [boolean, (open: boolean) => void] {
  const enabled = options?.enabled ?? true;
  const { pathname, hash, state } = useLocation();
  const navigate = useNavigate();
  const prevPathnameRef = useRef(pathname);
  const [open, setOpen] = useState(() => enabled && searchParams.get(key) === value);
  useEffect(() => {
    const pathnameChanged = prevPathnameRef.current !== pathname;
    prevPathnameRef.current = pathname;
    if (!enabled) {
      if (pathnameChanged) setOpen(false);
      return;
    }
    if (searchParams.get(key) === value) {
      setOpen(true);
      replaceSearchParamsKeepingHash(navigate, { pathname, hash, state }, searchParams, [key]);
      return;
    }
    if (pathnameChanged) {
      setOpen(false);
    }
  }, [enabled, hash, key, navigate, pathname, searchParams, state, value]);
  return [open, setOpen];
}
