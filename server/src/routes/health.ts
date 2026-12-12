import { Router } from "express";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import { authMiddleware, isAccessAuthorized } from "../middleware/auth";

const router = Router();

router.use(authMiddleware);

router.get("/", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const response: ApiResponse<{ status: string; timestamp: string; accessAuthorized: boolean }> = {
    success: true,
    data: {
      status: "ok",
      timestamp: new Date().toISOString(),
      accessAuthorized: isAccessAuthorized(req),
    },
    message: "服务运行正常。",
  };
  res.status(200).json(response);
});

export default router;
