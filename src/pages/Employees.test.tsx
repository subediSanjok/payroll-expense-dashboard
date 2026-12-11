import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { store } from "../app/store";
import Employees from "./Employees";

it("filters employees and marks a pending payment as paid", () => {
  render(<Provider store={store}><MemoryRouter><Employees /></MemoryRouter></Provider>);
  fireEvent.change(screen.getByRole("textbox", { name: "Filter employees" }), { target: { value: "Lana" } });
  expect(screen.getByText("Lana Steiner")).toBeInTheDocument();
  expect(screen.queryByText("Olivia Rhye")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
  expect(screen.getByText("Paid")).toBeInTheDocument();
});