import "@testing-library/jest-dom";
import { vi } from "vitest";

// jsdom has none, and an open tooltip measures itself with it.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

// Mock api-client
vi.mock("@/lib/api-client", () => ({
  apiClient: {
    request: vi.fn(),
    login: vi.fn(),
    getUsers: vi.fn(() => Promise.resolve([])),
    getClients: vi.fn(() => Promise.resolve([])),
    getLookupTable: vi.fn(() => Promise.resolve({ data: [] })),
  },
}));

// Mock UserContext
vi.mock("@/contexts/UserContext", () => ({
  useUser: vi.fn(() => ({
    currentUser: {
      id: 1,
      username: "testuser",
      role: "clinic_worker",
      clinic_id: 1,
    },
    currentClinic: {
      id: 1,
      name: "Test Clinic",
      unique_id: "test-clinic",
    },
    authState: "AUTHENTICATED",
    isLoading: false,
    setCurrentUser: vi.fn(),
    setCurrentClinic: vi.fn(),
    logout: vi.fn(),
    logoutUser: vi.fn(),
    logoutClinic: vi.fn(),
    refreshClinics: vi.fn(),
    clinicRefreshTrigger: 0,
  })),
  UserProvider: ({ children }: { children: React.ReactNode }) => children,
}));
