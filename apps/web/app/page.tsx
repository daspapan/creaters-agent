import { redirect } from "next/navigation";

/** The home page just forwards to the stories list (the dashboard layout handles sign-in). */
export default function Home() {
  redirect("/stories");
}
