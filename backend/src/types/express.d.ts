import type { AuthenticatedUser } from "../middleware/requireAuth";

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}
