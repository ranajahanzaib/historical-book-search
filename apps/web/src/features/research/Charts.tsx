"use client";
import * as d3 from "d3";
import Link from "next/link";
import { useEffect, useRef } from "react";
import type { DirectoryRecord, Period } from "./types";

export function TimelineChart({
  periods,
  selected,
  onRange,
  onYear,
  metric = "books",
  overlay = EMPTY_PERIODS,
  label,
}: {
  periods: Period[];
  selected?: [number, number];
  onRange?: (range: [number, number]) => void;
  onYear?: (year: number) => void;
  metric?: "books" | "authors";
  overlay?: Period[];
  label?: string;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const callbacks = useRef({ onRange, onYear });
  useEffect(() => {
    callbacks.current = { onRange, onYear };
  }, [onRange, onYear]);
  useEffect(() => {
    if (!svgRef.current || !periods.length) return;
    const svg = d3.select(svgRef.current);
    svg.selectAll("*").remove();
    const width = 900,
      height = 250,
      left = 55,
      right = 20,
      top = 15,
      bottom = 205;
    const extent = d3.extent(periods, (d) => d.year) as [number, number];
    const x = d3
      .scaleLinear()
      .domain([extent[0] - 1, extent[1] + 1])
      .range([left, width - right]);
    const y = d3
      .scaleLinear()
      .domain([0, d3.max(periods, (d) => d[metric]) || 1])
      .nice()
      .range([bottom, top]);
    const plot = svg.append("g");
    const axis = svg
      .append("g")
      .attr("transform", "translate(0," + bottom + ")");
    svg
      .append("g")
      .attr("transform", "translate(" + left + ",0)")
      .call(d3.axisLeft(y).ticks(5).tickFormat(d3.format("~s")));
    const marks = plot
      .selectAll("circle")
      .data(periods)
      .join("circle")
      .attr("cy", (d) => y(d[metric]))
      .attr("r", 4)
      .attr("fill", "var(--green)")
      .attr("tabindex", 0)
      .attr("role", "button")
      .attr("aria-label", (d) => d.year + ": " + d[metric] + " " + (label ?? metric))
      .on("click", (_, d) => callbacks.current.onYear?.(d.year))
      .on("keydown", (event, d) => {
        if (event.key === "Enter" || event.key === " ")
          callbacks.current.onYear?.(d.year);
      });
    marks.append("title").text((d) => d.year + ": " + d[metric] + " " + (label ?? metric));
    const overlayPath = overlay.length ? svg.append("path")
      .attr("fill", "none").attr("stroke", "#a66b32").attr("stroke-width", 3) : null;
    const draw = (scale: d3.ScaleLinear<number, number>) => {
      axis.call(d3.axisBottom(scale).ticks(9).tickFormat(d3.format("d")));
      marks
        .attr("cx", (d) => scale(d.year))
        .attr("visibility", (d) =>
          scale(d.year) < left || scale(d.year) > width - right
            ? "hidden"
            : "visible",
        );
      if (overlayPath) overlayPath.attr("d", d3.line<Period>()
        .x(d=>scale(d.year)).y(d=>y(d.books))(overlay));
    };
    draw(x);
    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([1, 30])
      .translateExtent([
        [left, 0],
        [width - right, height],
      ])
      .extent([
        [left, 0],
        [width - right, height],
      ])
      .on("zoom", (event) => draw(event.transform.rescaleX(x)));
    svg.call(zoom);
    const brush = svg.append("g").attr("class", "time-brush");
    const brushBehavior = d3
      .brushX<unknown>()
      .extent([
        [left, 218],
        [width - right, 244],
      ])
      .on("end", (event) => {
        if (event.selection && event.sourceEvent) {
          const [a, b] = event.selection as [number, number];
          callbacks.current.onRange?.([
            Math.ceil(x.invert(a)),
            Math.floor(x.invert(b)),
          ]);
        }
      });
    brush.call(brushBehavior);
    if (selected)
      brush.call(brushBehavior.move, selected.map(x) as [number, number]);
    return () => {
      svg.on(".zoom", null);
      svg.selectAll("*").remove();
    };
  }, [periods, metric, selected, overlay, label]);
  return (
    <svg
      ref={svgRef}
      viewBox="0 0 900 250"
      className="research-chart"
      aria-label={label ?? "Publication timeline by " + metric}
      role="img"
    />
  );
}

const EMPTY_PERIODS: Period[] = [];

export function SubjectTreemap({ subjects }: { subjects: DirectoryRecord[] }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const svg = d3.select(ref.current);
    svg.selectAll("*").remove();
    type TreeDatum = {
      id?: string;
      name?: string;
      books?: number;
      children?: TreeDatum[];
    };
    const root = d3
      .hierarchy<TreeDatum>({ children: subjects })
      .sum((d) => d.books ?? 0)
      .sort((a, b) => (b.value || 0) - (a.value || 0));
    const tree = d3.treemap<TreeDatum>().size([900, 360]).padding(2)(root);
    const leaves = tree.leaves();
    const nodes = svg
      .selectAll("a")
      .data(leaves.filter((d) => d.data.id))
      .join("a")
      .attr("href", (d) => "/subjects/" + encodeURIComponent(d.data.id!));
    nodes
      .append("rect")
      .attr("x", (d) => d.x0)
      .attr("y", (d) => d.y0)
      .attr("width", (d) => d.x1 - d.x0)
      .attr("height", (d) => d.y1 - d.y0)
      .attr("fill", (_, i) =>
        d3.interpolateGreens(0.35 + 0.5 * (1 - (i % 11) / 11)),
      );
    nodes
      .append("title")
      .text((d) => d.data.name + " · " + d.data.books + " books");
    nodes
      .filter((d) => d.x1 - d.x0 > 85 && d.y1 - d.y0 > 24)
      .append("text")
      .attr("x", (d) => d.x0 + 5)
      .attr("y", (d) => d.y0 + 16)
      .attr("fill", "#10251b")
      .attr("font-size", 11)
      .text((d) => (d.data.name || "").slice(0, Math.floor((d.x1 - d.x0) / 7)));
    return () => {
      svg.selectAll("*").remove();
    };
  }, [subjects]);
  return (
    <svg
      ref={ref}
      viewBox="0 0 900 360"
      className="research-chart"
      aria-label="Subject frequency treemap"
    />
  );
}

export function SubjectNetwork({
  root,
  related,
  edges,
}: {
  root: DirectoryRecord;
  related: DirectoryRecord[];
  edges: NonNullable<import("./types").Explore["edges"]>;
}) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const svg = d3.select(ref.current);
    svg.selectAll("*").remove();
    type Node = d3.SimulationNodeDatum & { id: string; name: string };
    const nodes: Node[] = [root, ...related.slice(0, 14)].map((d) => ({
      id: d.id,
      name: d.name,
    }));
    const ids = new Set(nodes.map((d) => d.id));
    const links = edges
      .filter((e) => ids.has(e.source) && ids.has(e.target))
      .map((e) => ({ source: e.source, target: e.target, books: e.books }));
    const sim = d3
      .forceSimulation(nodes)
      .force(
        "link",
        d3
          .forceLink<Node, (typeof links)[number]>(links)
          .id((d) => d.id)
          .distance(75),
      )
      .force("charge", d3.forceManyBody().strength(-180))
      .force("center", d3.forceCenter(450, 180))
      .force("collision", d3.forceCollide(24));
    const lines = svg
      .append("g")
      .selectAll("line")
      .data(links)
      .join("line")
      .attr("stroke", "var(--muted)")
      .attr("stroke-opacity", 0.45)
      .attr("stroke-width", (d) => Math.min(5, 1 + Math.sqrt(d.books)));
    const nodesEl = svg
      .append("g")
      .selectAll("a")
      .data(nodes)
      .join("a")
      .attr("href", (d) => "/subjects/" + encodeURIComponent(d.id));
    nodesEl
      .append("circle")
      .attr("r", (d) => (d.id === root.id ? 10 : 6))
      .attr("fill", "var(--green)");
    nodesEl
      .append("text")
      .attr("x", 9)
      .attr("y", 4)
      .attr("font-size", 10)
      .attr("fill", "var(--ink)")
      .text((d) => d.name.slice(0, 32));
    sim.on("tick", () => {
      lines
        .attr("x1", (d) => (d.source as unknown as Node).x || 0)
        .attr("y1", (d) => (d.source as unknown as Node).y || 0)
        .attr("x2", (d) => (d.target as unknown as Node).x || 0)
        .attr("y2", (d) => (d.target as unknown as Node).y || 0);
      nodesEl.attr("transform", (d) => "translate(" + d.x + "," + d.y + ")");
    });
    return () => {
      sim.stop();
      svg.selectAll("*").remove();
    };
  }, [root, related, edges]);
  return (
    <svg
      ref={ref}
      viewBox="0 0 900 360"
      className="research-chart"
      aria-label="Subjects appearing together in indexed books"
    />
  );
}

export function Bars({
  items,
  label,
}: {
  items: Array<{ label: string; value: number; href?: string }>;
  label: string;
}) {
  const max = Math.max(1, ...items.map((d) => d.value));
  return (
    <div className="research-bars" aria-label={label}>
      {items.map((d, i) => (
        <div className="bar-row" key={d.label + i}>
          {d.href ? (
            <Link href={d.href}>{d.label}</Link>
          ) : (
            <span>{d.label}</span>
          )}
          <div className="bar-track">
            <i style={{ width: (100 * d.value) / max + "%" }} />
          </div>
          <strong>{d.value.toLocaleString()}</strong>
        </div>
      ))}
    </div>
  );
}
