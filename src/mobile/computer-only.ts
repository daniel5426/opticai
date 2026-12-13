/** Exams, referrals and exam layouts are wide clinical forms. On a phone they are left out. */
const COMPUTER_ONLY_PAGE = /^\/(exams|referrals|exam-layouts)(\/|$)|^\/clients\/[^/]+\/(exams|referrals)\//;

export const isComputerOnlyPage = (pathname: string) => COMPUTER_ONLY_PAGE.test(pathname);
export const isComputerOnlyClientTab = (tab: string) => tab === "exams" || tab === "referrals";
