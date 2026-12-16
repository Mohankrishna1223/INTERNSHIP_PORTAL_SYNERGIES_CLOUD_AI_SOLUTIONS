import React from "react";
import { ChalkboardTeacher, SealCheck, PencilSimple, Checks } from "@phosphor-icons/react";
import LearningArt from "./LearningArt";

export default function WorkspaceArt({ role }) {
  if (role === "student") return <LearningArt />;
  const tutor = role === "tutor";
  const Symbol = tutor ? ChalkboardTeacher : SealCheck;
  const Badge = tutor ? PencilSimple : Checks;
  return (
    <div className="desk-art" aria-hidden="true">
      <div className="orbit" />
      <div className="paper">
        <Symbol size="55%" weight="duotone"/>
        <i/><i/><i/>
      </div>
      <div className="stamp"><Badge size="60%" weight="bold"/></div>
    </div>
  );
}
