import { useQuery } from "@tanstack/react-query";
import { getFirstNovelOnboarding } from "@/api/onboarding";
import { queryKeys } from "@/api/queryKeys";
import { useDemoSession } from "@/components/layout/demo/DemoRuntime";
import { useDemoModel } from "@/components/layout/demo/useDemoModelConnection";
import { applyTabModelToJourney } from "./demoJourney";

export function useFirstNovelJourney() {
  const demoSession = useDemoSession();
  const demo = useDemoModel();
  const query = useQuery({
    queryKey: queryKeys.onboarding.firstNovel,
    queryFn: getFirstNovelOnboarding,
    enabled: !demoSession || Boolean(demo),
    staleTime: 15_000,
    refetchInterval: (state) => state.state.data?.data?.refreshWhileRunning ? 5000 : false,
  });
  const projected = query.data?.data;
  const journey = demo && projected ? applyTabModelToJourney(projected, demo.phase === "ready") : projected;
  return { query, journey };
}
