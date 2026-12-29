import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

export type SearchTarget = {
  pathname: string;
  search: string;
  hash: string;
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
  navigate: (to: SearchTarget, options: { replace: true }) => void,
  location: { pathname: string; hash?: string },
  searchParams: URLSearchParams,
  removeKeys: readonly string[],
): void {
  navigate(buildReplacedSearchTarget(location, searchParams, removeKeys), { replace: true });
}

export function useOneShotSearchParamFlag(
  searchParams: URLSearchParams,
  key: string,
  value: string,
): [boolean, (open: boolean) => void] {
  const { pathname, hash } = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(() => searchParams.get(key) === value);
  useEffect(() => {
    if (searchParams.get(key) !== value) return;
    replaceSearchParamsKeepingHash(navigate, { pathname, hash }, searchParams, [key]);
  }, [hash, key, navigate, pathname, searchParams, value]);
  return [open, setOpen];
}
