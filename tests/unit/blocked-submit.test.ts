import { describe, expect, it, vi } from "vitest";
import { guardBlockedSubmit } from "@/components/upload/blocked-submit";

function submitEvent() {
  return { preventDefault: vi.fn() };
}

function notice() {
  return { focus: vi.fn(), scrollIntoView: vi.fn() };
}

describe("guardBlockedSubmit — aria-disabled submit", () => {
  it("does not submit while blocked and moves focus to the notice", () => {
    const event = submitEvent();
    const target = notice();
    const onSubmit = vi.fn();
    guardBlockedSubmit(event, true, target, onSubmit);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(target.focus).toHaveBeenCalledOnce();
    expect(target.focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(target.scrollIntoView).toHaveBeenCalledOnce();
  });

  it("still does not submit when the notice is not mounted yet", () => {
    const event = submitEvent();
    const onSubmit = vi.fn();
    guardBlockedSubmit(event, true, null, onSubmit);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });

  it("passes the event through untouched when submit is not blocked", () => {
    const event = submitEvent();
    const target = notice();
    const onSubmit = vi.fn();
    guardBlockedSubmit(event, false, target, onSubmit);
    expect(onSubmit).toHaveBeenCalledWith(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(target.focus).not.toHaveBeenCalled();
  });
});
