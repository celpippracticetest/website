"use client";
import { useRef, useState, useEffect } from "react";
import { Button } from "@/components/ui/button";

import { ArrowLeft, CircleAlert, LoaderCircle, X } from "lucide-react";
import { TPracticeDto } from "@/models/practice.model";
import useStore from "@/store";

import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { useHybridWebUser } from "@/hooks/useHybridWebUser";
import { hasPaidPracticeAccess } from "@/lib/subscriptionAccess";
import { isFreeGuestMockExam } from "@/lib/freeMockExam";
import { saveGuestSpeakingAnswer } from "@/lib/guestMockAnswers";
import SvgArrowRight from "@/components/icons/ArrowRight";

import UpgradeModal from "@/components/modal/UpgradeModal";
import LoginModal from "@/components/modal/LoginModal";
import SvgCheckCircle from "@/components/icons/CheckCircle";
import SvgRecording from "@/components/icons/Recording";
import SvgSpeakingPart from "@/components/icons/SpeakingPart";
import SvgWritingPart from "@/components/icons/WritingPart";
import SvgListeningPart from "@/components/icons/ListeningPart";
import SvgReadingPart from "@/components/icons/ReadingPart";
import { ActivityLogger } from "@/lib/userActivity";
import { PRACTICE_PARTS } from "@/constants";
import ExamHeader from "./components/ExamHeader";
import Link from "next/link";
import { useEnsureMockExamAttemptId } from "@/hooks/useEnsureMockExamAttemptId";
import InvalidMockAttempt from "./InvalidMockAttempt";
import { mockExamPartHref, mockExamResultsHref } from "@/lib/mockExamAttemptId";

interface SpeakingExamViewProps {
  practice: TPracticeDto;
  partId: number;
  examNumber?: number;
}

/** m:ss for the header timer. */
function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const SpeakingExamView = ({
  practice,
  partId,
  examNumber,
}: SpeakingExamViewProps) => {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const section = searchParams.get("section");
  const { attemptId, isInvalidAttempt } = useEnsureMockExamAttemptId(
    practice.taskId,
  );
  const [sendingResult] = useState(false);
  const [passageIndex, setPassageIndex] = useState(0);

  const preparationSeconds = partId == 17 || partId == 18 ? 60 : 30;
  // Speaking parts 13-20 = Tasks 1-8. Only Task 1 (13) and Task 7 (19) get 90s; Task 6 (18) is 60s.
  const recordingSeconds = partId === 13 || partId === 19 ? 90 : 60;
  const [time, setTime] = useState(preparationSeconds);
  const [recordingTime, setRecordingTime] = useState(recordingSeconds);

  const [showLoginModal, setShowLoginModal] = useState(false);
  const { user, isLoaded, isSignedIn } = useHybridWebUser();
  const freeUser = user?.publicMetadata.plan == "free";
  const noUser = isLoaded ? !isSignedIn : false;
  const [showModal, setShowModal] = useState(false);
  const [page, setPage] = useState(partId == 13 ? "description" : "question");
  const [progressBar, setProgressBar] = useState(0);
  const [isSubmit, setIsSubmit] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [audioURL, setAudioURL] = useState<string | null>(null);
  useEffect(() => {
    if (audioURL) {
      console.log("Audio recorded:", audioURL);
    }
  }, [audioURL]);
  useEffect(() => {
    if (sendingResult) {
      console.log("Sending result...");
    }
  }, [sendingResult]);
  const [micStream, setMicStream] = useState<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const hasStartedRecordingRef = useRef(false);
  const audioChunks = useRef<Blob[]>([]);
  const freeMock = isFreeGuestMockExam({ order: examNumber });
  const shouldShowPractice =
    freeMock ||
    practice.isFree ||
    hasPaidPracticeAccess(user?.publicMetadata?.plan);

  const [examScoringError, setExamScoringError] = useState<string | null>(null);
  const sendingRef = useRef(false);
  const lastExamRecordingRef = useRef<FormData | null>(null);
  const [errorAccessingMicrophone, setErrorAccessingMicrophone] =
    useState(false);
  const openPremiumPlanModal = useStore(
    (state) => state.openPremiumPlanModal,
  );

  useEffect(() => {
    if (freeMock) return;
    if (
      isLoaded &&
      (!user || !hasPaidPracticeAccess(user.publicMetadata?.plan as string))
    ) {
      router.push("/exam-overview");
    }
  }, [isLoaded, user, router, freeMock]);
  const startRecording = async () => {
    try {
      if (!user && !freeMock) {
        openPremiumPlanModal();
        return;
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      setMicStream(stream);

      mediaRecorderRef.current = new MediaRecorder(stream);
      audioChunks.current = [];

      mediaRecorderRef.current.ondataavailable = (event: BlobEvent) => {
        if (event.data.size > 0) {
          audioChunks.current.push(event.data);
        }
      };

      // Remove onstop logic; handled in stopRecording.

      mediaRecorderRef.current.start();

      setIsRecording(true);
    } catch (err) {
      console.error(err);
      setErrorAccessingMicrophone(true);
    }
  };

  /** Send one recording; guarded against double sends. "Try again" resends it. */
  const sendExamRecording = async (formData: FormData) => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setExamScoringError(null);
    setProgressBar(1);
    const progressInterval = setInterval(() => {
      setProgressBar((prev) => (prev < 100 ? prev + 1 : prev));
    }, 320);

    try {
      const scoringStartedAt = Date.now();
      const response = await fetch("/api/exams/answers/speaking", {
        method: "POST",
        body: formData,
      });
      clearInterval(progressInterval);
      if (!response.ok) {
        const errorBody = (await response.json().catch(() => ({}))) as { code?: string };
        console.error("Failed to upload audio", response.status, errorBody);
        setProgressBar(0);
        setExamScoringError(
          errorBody.code === "ASR_PAYMENT_REQUIRED"
            ? "Speaking scoring is temporarily unavailable. Please try again a little later."
            : "We couldn't score your answer. Your recording is saved, so you can try again.",
        );
        return;
      }
      setProgressBar(100);

      const result = await response.json();
      const latencySec = Math.max(
        0,
        Math.round((Date.now() - scoringStartedAt) / 1000),
      );
      // Log mock exam part completed
      const loggerAttemptId =
        searchParams.get("attemptId") ||
        `mock_${practice.taskId}_${Date.now()}`;
      await ActivityLogger.mockCompleted(
        loggerAttemptId,
        practice.taskId.toString(),
        undefined, // Score will be available later
        undefined, // Breakdown will be available later
        recordingTime,
      );
      if (result?.usage) {
        await ActivityLogger.aiFeedbackGenerated(
          "mock",
          "Speaking",
          result.usage.prompt_tokens || 0,
          result.usage.completion_tokens || 0,
          loggerAttemptId,
          latencySec,
        );
      }

      setIsSubmit(true);
    } catch (error) {
      clearInterval(progressInterval);
      console.error("Error uploading audio:", error);
      setProgressBar(0);
      setExamScoringError("We couldn't reach the server. Check your connection and try again.");
    } finally {
      sendingRef.current = false;
    }
  };

  const stopRecording = async () => {
    if (!mediaRecorderRef.current) return;

    // Stop the recorder and wait for onstop event
    await new Promise<void>((resolve) => {
      const recorder = mediaRecorderRef.current!;
      recorder.onstop = () => resolve();
      recorder.stop();
    });

    // Stop microphone tracks
    if (micStream) {
      micStream.getTracks().forEach((track) => track.stop());
      setMicStream(null);
    }
    setIsRecording(false);

    // Begin upload UI
    setProgressBar(1);
    const blob = new Blob(audioChunks.current, { type: "audio/m4a" });
    const url = URL.createObjectURL(blob);
    setAudioURL(url);

    if (freeMock && !user) {
      setProgressBar(1);
      await saveGuestSpeakingAnswer({
        examId: practice.taskId,
        attemptId,
        partId,
        audio: blob,
      });
      setProgressBar(100);
      setIsSubmit(true);
      return;
    }

    const formData = new FormData();
    formData.append("audio", blob, "recording.m4a");
    formData.append("examId", practice.taskId);
    formData.append("partId", partId.toString());
    formData.append("attemptId", attemptId || "");

    lastExamRecordingRef.current = formData;
    await sendExamRecording(formData);
  };

  const cancelRecording = async () => {
    if (mediaRecorderRef.current) {
      mediaRecorderRef.current.onstop = null;
      if (mediaRecorderRef.current.state === "recording") {
        mediaRecorderRef.current.stop();
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    if (micStream) {
      micStream.getTracks().forEach((track) => track.stop());
      setMicStream(null);
    }
    audioChunks.current = [];
    setAudioURL(null);
    setIsRecording(false);
    setIsSubmit(false);
    setProgressBar(0);
    hasStartedRecordingRef.current = false;
    setTime(preparationSeconds);
    setRecordingTime(recordingSeconds);
  };

  // Preparation timer and trigger recording
  useEffect(() => {
    if (time > 0) {
      const prepTimer = setInterval(() => setTime((prev) => prev - 1), 1000);
      return () => clearInterval(prepTimer);
    }
    if (
      time === 0 &&
      page === "question" &&
      !isSubmit &&
      !isRecording &&
      !hasStartedRecordingRef.current
    ) {
      hasStartedRecordingRef.current = true;
      setProgressBar(1);
      setIsRecording(true);
      startRecording();
    }
  }, [time, page, isSubmit, isRecording]);

  // Recording timer and auto-stop
  useEffect(() => {
    if (isRecording && recordingTime > 0) {
      const recTimer = setInterval(
        () => setRecordingTime((prev) => prev - 1),
        1000,
      );
      return () => clearInterval(recTimer);
    }
    if (recordingTime === 0 && isRecording) {
      stopRecording();
      setIsSubmit(true);
    }
  }, [recordingTime, isRecording]);

  // Reset state when practice or part changes
  useEffect(() => {
    setPassageIndex(0);
    setIsSubmit(false);
    setProgressBar(0);
    setAudioURL(null);
    setPage(partId === 13 ? "description" : "question");
    if (isRecording) {
      cancelRecording();
    }
    setTime(partId === 17 || partId === 18 ? 60 : 30);
    setRecordingTime(recordingSeconds);
    hasStartedRecordingRef.current = false;

    // Log mock exam started when component mounts
    if (user && practice.taskId) {
      const loggerAttemptId =
        searchParams.get("attemptId") ||
        `mock_${practice.taskId}_${Date.now()}`;
      ActivityLogger.mockStarted(loggerAttemptId, practice.taskId.toString());
    }
  }, [practice.taskId, partId, user]);

  const [menuShowModal, setMenuShowModal] = useState(false);
  interface PracticeSection {
    title: string;
    color: string;
    icon: React.ReactNode;
    route: string;
    bgColor: string;
  }
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setMenuShowModal(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);
  const practiceSections: PracticeSection[] = [
    {
      title: "Listening",
      color: "text-[#316BFF]",
      icon: <SvgListeningPart />,
      bgColor: "bg-[#D1DEFF]",
      route: "listening",
    },
    {
      title: "Reading",
      color: "text-[#F27059]",
      bgColor: "bg-[#FFE2E8]",
      icon: <SvgReadingPart />,
      route: "reading",
    },
    {
      title: "Writing",
      color: "text-[#0DAA94]",
      icon: <SvgWritingPart />,
      bgColor: "bg-[#F0FFFD]",
      route: "writing",
    },

    {
      title: "Speaking",
      color: "text-[#EE4266]",
      icon: <SvgSpeakingPart />,
      bgColor: "bg-[#FFEBD6]",

      route: "speaking",
    },
  ];
  const sectionRanges: Record<string, { start: number; end: number }> = {
    listening: { start: 0, end: 6 },
    reading: { start: 6, end: 10 },
    writing: { start: 10, end: 12 },
    speaking: { start: 12, end: 20 },
  };

  const getPartsForSection = (route: string) => {
    const range = sectionRanges[route];
    if (!range) return [] as { title: string; index: number }[];
    const slice = PRACTICE_PARTS.slice(range.start, range.end);
    return slice.map((title, i) => ({ title, index: range.start + i + 1 }));
  };

  if (isInvalidAttempt) {
    return <InvalidMockAttempt />;
  }

  return (
    <div className="h-full mx-auto w-full  transition-all duration-300 flex gap-5">
      {freeUser ? (
        showModal && <UpgradeModal setShowModal={setShowModal} />
      ) : noUser ? (
        showLoginModal && <LoginModal setShowLoginModal={setShowLoginModal} />
      ) : (
        <></>
      )}

      <div className="flex flex-col w-full">
        <ExamHeader
          examPractice="Speaking"
          ref={ref}
          setShowModal={setMenuShowModal}
          menuShowModal={menuShowModal}
          examId={practice.taskId}
          partId={partId}
          examName={practice.name}
          examNumber={examNumber}
          practiceSections={practiceSections}
          getPartsForSection={getPartsForSection}
        />

        <div className="bg-white rounded-xl flex flex-col screen1280:!h-[920px] overflow-scroll border border-[#D5D6D8] w-full">
          <div className="flex justify-between pb-[21px]  lg:items-center gap-2 lg:gap-0 px-6 py-4 border-b border-[#D5D6D8] lg:flex-row flex-col w-full  h-auto bg-[#FFEBD6]">
            <div className="flex screen744:!items-center flex-col-reverse screen744:!flex-row gap-[16px]">
              <div className="flex gap-2 flex-col screen744:!shrink-0">
                <span>{PRACTICE_PARTS[partId - 1]}</span>
                <span className="font-normal text-[14px] text-[#37465C]">
                  Speaking Task {partId - 12}
                </span>
              </div>
            </div>
            {
              <div className="flex items-center gap-2 justify-end pb-[10px] ">
                {page === "question" && (
                  <div className="flex justify-center items-center lg:flex-row flex-col">
                    <div className="text-[14px] font-bold gap-2 text-center text-[#EE4266] flex items-center">
                      <p>
                        {time > 0
                          ? `Prep ${formatClock(time)}`
                          : isRecording && recordingTime > 0
                            ? `Recording ${formatClock(recordingTime)}`
                            : "Time's Up!"}
                      </p>
                    </div>
                  </div>
                )}
                <button
                  onClick={() => {
                    const query = section ? `?section=${section}` : "";
                    if (isRecording) cancelRecording();
                    if (page == "description" && passageIndex == 0) {
                      if (
                        partId === 1 ||
                        (section === "speaking" && partId === 13)
                      ) {
                        router.push("/exam-overview");
                      } else {
                        const attemptId = searchParams.get("attemptId");
                        const attemptQuery = attemptId
                          ? `attemptId=${attemptId}`
                          : "";
                        const finalQuery = query
                          ? attemptQuery
                            ? `?${attemptQuery}&${query.replace("?", "")}`
                            : query
                          : attemptQuery
                            ? `?${attemptQuery}`
                            : "";

                        const prevPartId = partId - 1;
                        const prevUrl = pathname.includes(`/part${partId}`)
                          ? pathname.replace(
                              `/part${partId}`,
                              `/part${prevPartId}`,
                            ) + finalQuery
                          : `/exams/exam_${practice.taskId}/part${prevPartId}${finalQuery}`;
                        router.push(prevUrl);
                      }
                    } else if (page == "question" && partId === 13) {
                      setPage("description");
                    } else if (page == "question") {
                      const attemptId = searchParams.get("attemptId");
                      const attemptQuery = attemptId
                        ? `attemptId=${attemptId}`
                        : "";
                      const finalQuery = query
                        ? attemptQuery
                          ? `?${attemptQuery}&${query.replace("?", "")}`
                          : query
                        : attemptQuery
                          ? `?${attemptQuery}`
                          : "";

                      const prevPartId = partId - 1;
                      const prevUrl = pathname.includes(`/part${partId}`)
                        ? pathname.replace(
                            `/part${partId}`,
                            `/part${prevPartId}`,
                          ) + finalQuery
                        : `/exams/exam_${practice.taskId}/part${prevPartId}${finalQuery}`;
                      router.push(prevUrl);
                    } else if (page == "evaluateResult") {
                      setPage("question");
                    }
                    setTime(partId == 17 || partId == 18 ? 60 : 30);
                  }}
                  className="cursor-pointer inline-flex items-center justify-center border-[1px] border-[#37465C] rounded-[100%]  w-[40px] h-[40px]"
                >
                  <ArrowLeft size={18} strokeWidth={1.7}></ArrowLeft>
                </button>
                <button
                  onClick={() => {
                    const query = section ? `?section=${section}` : "";
                    if (isRecording) cancelRecording();
                    if (page == "description") {
                      setPage("question");
                      setTime(partId == 17 || partId == 18 ? 60 : 30);
                    } else if (page == "question") {
                      if (partId == 20) {
                        setPage("evaluateResult");
                        setTime(10);
                      } else {
                        const attemptId = searchParams.get("attemptId");
                        const attemptQuery = attemptId
                          ? `attemptId=${attemptId}`
                          : "";
                        const finalQuery = query
                          ? attemptQuery
                            ? `?${attemptQuery}&${query.replace("?", "")}`
                            : query
                          : attemptQuery
                            ? `?${attemptQuery}`
                            : "";

                        const nextPartId = partId + 1;
                        const nextUrl = pathname.includes(`/part${partId}`)
                          ? pathname.replace(
                              `/part${partId}`,
                              `/part${nextPartId}`,
                            ) + finalQuery
                          : `/exams/exam_${practice.taskId}/part${nextPartId}${finalQuery}`;
                        router.push(nextUrl);
                        setTime(partId == 17 || partId == 18 ? 60 : 30);
                      }
                    } else if (page == "evaluateResult") {
                      router.push(
                        mockExamResultsHref(practice.taskId, attemptId),
                      );
                      setTime(partId == 17 || partId == 18 ? 60 : 30);
                    }
                  }}
                  className={
                    "cursor-pointer flex items-center gap-[8px] justify-center h-[40px] font-normal text-[#212E42] text-[14px] w-[96px] bg-white rounded-[24px]"
                  }
                >
                  {section === "speaking" && partId >= 20
                    ? "Finish Exam"
                    : "Next"}
                  <SvgArrowRight />
                </button>
              </div>
            }
          </div>
          <div className="flex flex-col h-full overflow-hidden w-full">
            {page == "evaluateResult" && !sendingResult && (
              <div className="flex flex-col items-center justify-center h-full p-6 text-center">
                <p className="text-[16px] font-bold text-[#212E42] mb-4">
                  Evaluation Complete!
                </p>
                <a href={mockExamResultsHref(practice.taskId, attemptId)}>
                  <button className="bg-[#4A7DFF] text-white flex items-center rounded-[24px] px-[24px] h-[40px] cursor-pointer ">
                    View Results
                  </button>
                </a>
              </div>
            )}
            {page == "evaluateResult" && sendingResult && (
              <div className="flex flex-col items-center justify-center h-full p-6 text-center">
                <div className="mb-8">
                  <div className="w-16 h-16 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
                  <p className="text-2xl font-bold text-gray-800 mb-2">
                    Evaluating your answers...
                  </p>
                  <p className="text-gray-600">Please wait {time} seconds</p>
                </div>
                <p className="text-[14px] text-gray-500 max-w-md">
                  We are calculating your score and analyzing your performance
                  across all sections.
                </p>
              </div>
            )}
            {page == "description" && (
              <div className="p-6">
                <p className="text-lg font-bold text-gray-800 mb-2">
                  What is this part?
                </p>
                <div className="prose max-w-none text-[14px] marker:text-blue-600">
                  <ul>
                    <li>you will have 8 tasks of speaking.</li>
                  </ul>
                </div>
              </div>
            )}
            {page == "question" && (
              <div className="h-full overflow-hidden ">
                <div className="grid lg:grid-cols-2 grid-cols-1 h-full w-full">
                  <div className="p-4 overflow-y-auto lg:border-r border-r-0 border-b lg:border-b-0 border-slate-300 [&::-webkit-scrollbar]:w-2  [&::-webkit-scrollbar-thumb]:bg-slate-300 [&::-webkit-scrollbar-thumb]:rounded-full  [&::-webkit-scrollbar-track]:bg-slate-100">
                    <div className="relative">
                      {practice.passages[0].body &&
                      practice.passages[0].body?.length > 30 ? (
                        <>
                          {!practice.passages[0].pictureUrl && (
                            <p className="text-[14px] text-gray-400 mb-2">
                              Read the following Message
                            </p>
                          )}
                          <p className="whitespace-pre-line font-normal leading-6 mb-4">
                            {!shouldShowPractice ? (
                              <>
                                <span>
                                  {practice.passages[0].body?.slice(0, 150)}
                                </span>
                                <span className="text-slate-500 blur-sm">
                                  {practice.passages[0].body?.slice(100)}
                                </span>
                              </>
                            ) : (
                              <span>{practice.passages[0].body}</span>
                            )}
                          </p>
                        </>
                      ) : (
                        <p className="text-[14px] text-gray-400 mb-2">
                          Read the following Message, Photo or Diagram
                        </p>
                      )}
                      {practice.passages[0].pictureUrl && (
                        <>
                          <img
                            src={practice.passages[0].pictureUrl}
                            alt={practice.passages[0].title}
                            className={`w-full h-auto mb-4 rounded-lg shadow-md ${
                              !shouldShowPractice ? "blur-sm" : ""
                            }`}
                          />
                        </>
                      )}
                      <p className=" text-[14px] text-slate-500">
                        Preparation time:{" "}
                        <b className="text-[#F27059] text-[16px]">
                          {partId == 17 || partId == 18 ? 60 : 30}s
                        </b>
                      </p>
                      <p className="text-[14px] mt-[8px] text-slate-500">
                        Recording time:{" "}
                        <b className="text-[#F27059] text-[16px]">
                          {recordingSeconds}s
                        </b>
                      </p>

                      {!shouldShowPractice && (
                        <div className="absolute inset-0 top-20 items-center justify-center flex flex-col gap-2">
                          <Button
                            variant="outline"
                            className="flex mt-[32px] gap-[8px] text-white items-center text-[14px] font-normal justify-center cursor-pointer rounded-[24px] bg-[#4A7DFF]"
                            onClick={() => {
                              if (freeUser) {
                                setShowModal(true);
                              } else {
                                setShowLoginModal(true);
                              }
                            }}
                          >
                            Upgrade to Pro
                            <SvgArrowRight />
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="p-4 overflow-y-auto [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-thumb]:bg-slate-300 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-track]:bg-slate-100">
                    <div className="flex flex-col items-center space mb-4">
                      <div className="w-full flex flex-col items-center">
                        <h3 className="text-[16px] font-bold text-center w-full">
                          {isRecording
                            ? "Recording Time"
                            : time > 0 && !isSubmit && progressBar == 0
                              ? "Preparation Time"
                              : ""}
                        </h3>
                      </div>
                      <div
                        className={`${
                          errorAccessingMicrophone ? "mt-0" : "mt-[24px]"
                        } w-full flex flex-col items-center`}
                      >
                        <div className="flex flex-col items-center w-full justify-center">
                          {examScoringError ? (
                            <div role="alert" className="mb-[16px] w-full max-w-[420px] rounded-[12px] border border-[#FF8FA7] bg-[#FFF5F7] p-[16px] text-center">
                              <p className="m-0 text-[14px] font-semibold text-[#212E42]">{examScoringError}</p>
                              <button
                                type="button"
                                disabled={progressBar > 0 && progressBar < 100}
                                onClick={() => {
                                  const last = lastExamRecordingRef.current;
                                  if (last) void sendExamRecording(last);
                                }}
                                className="mt-[12px] h-[40px] cursor-pointer rounded-[24px] border-0 bg-[#4A7DFF] px-[24px] text-[14px] font-semibold text-white disabled:opacity-60"
                              >
                                Try again
                              </button>
                            </div>
                          ) : null}
                          {errorAccessingMicrophone ? (
                            <div
                              role="alert"
                              className="relative h-[204px] border border-[#FF8FA7] rounded-[12px]"
                            >
                              <div className="flex px-[16px] items-center gap-2 h-[44px] bg-[#FFE2E8] rounded-tl-[12px] rounded-tr-[12px]">
                                <CircleAlert
                                  width={24}
                                  height={24}
                                  viewBox="0 0 24 24"
                                  className="text-[#EE4266] "
                                />
                                <h5 className=" font-semibold text-[14px]">
                                  Can&apos;t Use Microphone!
                                </h5>
                              </div>
                              <div className="text-[14px] p-[16px] text-[#212E42]  font-semibold">
                                We don&apos;t have permission to use your
                                microphone.
                                <ol className="mt-[16px] font-normal">
                                  <li>
                                    Click &apos;Settings&apos; icon near the
                                    website address.
                                  </li>
                                  <li>
                                    Find &apos;Microphone&apos; and set it to
                                    Allow.
                                  </li>
                                  <li>Refresh the page.</li>
                                </ol>
                              </div>
                            </div>
                          ) : isRecording ? (
                            <div className="flex flex-col items-center relative justify-center w-full">
                              <div className="text-[16px] text-[#EE4266] font-semibold text-center w-full">
                                {recordingTime} s
                              </div>
                              <div className="text-[#212E42] mt-[24px]">
                                Recording...
                              </div>
                              <div className="relative flex flex-col items-center mt-[24px]">
                                <button
                                  className="cursor-pointer"
                                  onClick={() => {
                                    stopRecording();
                                  }}
                                >
                                  <SvgRecording />
                                </button>
                                <button
                                  className="whitespace-nowrap text-[14px] font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 text-primary-foreground px-4 py-2 w-12 h-12 mt-4 shadow-sm border border-gray-300 rounded-full flex items-center justify-center bg-white hover:bg-gray-300"
                                  onClick={() => {
                                    cancelRecording();
                                  }}
                                >
                                  <X
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    className="lucide lucide-x w-8 h-8 text-gray-600"
                                  />
                                </button>
                              </div>
                            </div>
                          ) : time > 0 && !isSubmit && progressBar == 0 ? (
                            <div className="flex flex-col items-center relative justify-center w-full">
                              <div className="relative w-16 h-16">
                                <svg width="64" height="64" viewBox="0 0 64 64">
                                  <g transform="rotate(-90 32 32)">
                                    <circle
                                      cx="32"
                                      cy="32"
                                      r="30"
                                      stroke="#D5D6D8"
                                      strokeWidth="4"
                                      fill="none"
                                    />
                                    <circle
                                      cx="32"
                                      cy="32"
                                      r="30"
                                      stroke="#316BFF"
                                      strokeWidth="4"
                                      fill="none"
                                      strokeDasharray={2 * Math.PI * 30}
                                      strokeDashoffset={
                                        ((preparationSeconds - time) /
                                          preparationSeconds) *
                                        2 *
                                        Math.PI *
                                        30
                                      }
                                      style={{
                                        transition:
                                          "stroke-dashoffset 1s linear",
                                      }}
                                    />
                                  </g>
                                  <text
                                    x="32"
                                    y="36"
                                    textAnchor="middle"
                                    fill="#316BFF"
                                    fontSize="14"
                                    fontWeight="bold"
                                  >
                                    {time}
                                  </text>
                                </svg>
                              </div>
                            </div>
                          ) : isSubmit && progressBar == 100 ? (
                            <div className="flex flex-col items-center gap-4">
                              <div className="flex flex-col items-center gap-2">
                                <SvgCheckCircle />
                                <span className="text-green-700 font-bold text-xl">
                                  Your recording submitted!
                                </span>
                                <p className="text-gray-600">
                                  You can now proceed to the next step.
                                </p>
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-col items-center justify-center mx-auto space-y-2 w-full">
                              <div className="text-center text-[14px] font-medium text-gray-800 mb-2 w-full">
                                Upload recording...
                              </div>
                              <LoaderCircle className="w-8 h-8 text-gray-800 animate-spin"></LoaderCircle>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default SpeakingExamView;
