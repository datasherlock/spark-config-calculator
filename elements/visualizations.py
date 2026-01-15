
import plotly.graph_objects as go
import plotly.express as px
import pandas as pd
import math

def visualize_memory_breakdown(storage_memory, execution_memory, user_memory, reserved_memory):
    """
    Creates a waterfall chart showing the memory breakdown of a Spark executor.
    """
    fig = go.Figure(go.Waterfall(
        name = "Memory Breakdown",
        orientation = "v",
        measure = ["relative", "relative", "relative", "relative", "total"],
        x = ["Reserved", "User", "Storage", "Execution", "Total"],
        textposition = "outside",
        text = [f"{int(reserved_memory)}MB", f"{int(user_memory)}MB", f"{int(storage_memory)}MB", f"{int(execution_memory)}MB", f"{int(reserved_memory + user_memory + storage_memory + execution_memory)}MB"],
        y = [reserved_memory, user_memory, storage_memory, execution_memory, 0],
        connector = {"line": {"color": "rgb(63, 63, 63)"}},
    ))

    fig.update_layout(
        title = "Executor Memory Breakdown",
        showlegend = False,
        height=400,
        margin=dict(l=20, r=20, t=40, b=20)
    )
    return fig

def visualize_partition_core_ratio(ratio, recommended_min=2, recommended_max=4):
    """
    Creates a gauge chart for Partition-to-Core Ratio.
    """
    color = "green"
    if ratio < recommended_min or ratio > recommended_max:
        color = "red"
    
    fig = go.Figure(go.Indicator(
        mode = "gauge+number",
        value = ratio,
        title = {'text': "Partition to Core Ratio"},
        domain = {'x': [0, 1], 'y': [0, 1]},
        gauge = {
            'axis': {'range': [None, max(ratio * 1.5, recommended_max * 1.5)]},
            'bar': {'color': color},
            'steps': [
                {'range': [0, recommended_min], 'color': "lightgray"},
                {'range': [recommended_min, recommended_max], 'color': "lightgreen"},
                {'range': [recommended_max, max(ratio * 1.5, recommended_max * 1.5)], 'color': "lightgray"}
            ],
            'threshold': {
                'line': {'color': "red", 'width': 4},
                'thickness': 0.75,
                'value': ratio
            }
        }
    ))
    
    fig.update_layout(height=300, margin=dict(l=20, r=20, t=40, b=20))
    return fig

def visualize_cluster_capacity(required_memory, available_memory):
    """
    Creates a bar chart comparing required memory vs available memory per executor.
    """
    fig = go.Figure()
    
    fig.add_trace(go.Bar(
        x=['Required', 'Available'],
        y=[required_memory, available_memory],
        marker_color=['indianred' if required_memory > available_memory else 'lightskyblue', 'lightgreen'],
        text=[f"{required_memory:.1f} GB", f"{available_memory:.1f} GB"],
        textposition='auto',
    ))
    
    fig.update_layout(
        title="Executor Memory: Required vs Available",
        yaxis_title="Memory (GB)",
        height=400,
        margin=dict(l=20, r=20, t=40, b=20)
    )
    return fig

def visualize_memory_recommendation_story(
    partition_size, cores, spill_factor, memory_fraction, reserved_memory=300
):
    """
    Creates a waterfall chart explaining how the recommended memory is calculated.
    Builds up from raw data requirement to final recommended memory.
    """
    # 1. Base Requirement: Data that MUST fit in memory (per executor)
    base_data_req = partition_size * cores
    
    # 2. Disk Spill Savings (if any)
    # The formula effectively reduces the "Base Data" requirement by the spill factor BEFORE dividing by memory_fraction
    # Req = (Base * (1-Spill)) / Fraction ...
    # Let's show it as: Base -> Less Spill -> Plus Overhead -> Plus Reserved
    
    spill_savings = base_data_req * spill_factor
    adjusted_base = base_data_req - spill_savings
    
    # 3. User Memory Overhead
    # The 'usable' fraction for execution+storage is 'memory_fraction'.
    # So we need Total * Fraction = AdjustedBase
    # Total = AdjustedBase / Fraction
    # Overhead = Total - AdjustedBase = AdjustedBase * (1/Fraction - 1)
    
    total_onheap_needed_excl_reserved = adjusted_base / memory_fraction
    user_memory_overhead = total_onheap_needed_excl_reserved - adjusted_base
    
    # 4. Final Total (excluding reserved)
    # This is total_onheap_needed_excl_reserved
    
    # 5. Plus Reserved
    final_total = total_onheap_needed_excl_reserved + reserved_memory
    
    fig = go.Figure(go.Waterfall(
        name = "Recommendation Logic",
        orientation = "v",
        measure = ["relative", "relative", "relative", "relative", "total"],
        x = [
            "Base Data Requirement<br>(Parts × Cores)", 
            "Disk Spill Savings<br>(Optimizable)", 
            "User Memory Buffer<br>(1 - Spark Fraction)", 
            "Spark Reserved", 
            "<b>Recommended Total</b>"
        ],
        textposition = "outside",
        text = [
            f"+{int(base_data_req)} MB", 
            f"-{int(spill_savings)} MB", 
            f"+{int(user_memory_overhead)} MB", 
            f"+{int(reserved_memory)} MB", 
            f"<b>{int(final_total)} MB</b>"
        ],
        y = [
            base_data_req, 
            -spill_savings, 
            user_memory_overhead, 
            reserved_memory, 
            0
        ],
        connector = {"line": {"color": "rgb(63, 63, 63)"}},
        decreasing = {"marker": {"color": "mediumseagreen"}},  # Savings are green
        increasing = {"marker": {"color": "indianred"}},      # Costs are red
        totals = {"marker": {"color": "royalblue"}}
    ))

    fig.update_layout(
        title = "How we calculated your memory recommendation",
        showlegend = False,
        height=450,
        margin=dict(l=20, r=20, t=50, b=20),
        waterfallgap = 0.3
    )
    return fig

def visualize_partition_count_logic(cores, ratio):
    """
    Creates a visual representation of the partition count calculation.
    Target Partition Count = Total Cores * Tasks Per Core
    """
    total_partitions = int(cores * ratio)
    
    fig = go.Figure(go.Indicator(
        mode = "number+delta",
        value = total_partitions,
        title = {"text": f"Partition Count<br><span style='font-size:0.8em;color:gray'>({int(cores)} Cores × {ratio} Tasks/Core)</span>"},
        domain = {'x': [0, 1], 'y': [0, 1]}
    ))
    
    fig.update_layout(
        height=200, 
        margin=dict(l=20, r=20, t=40, b=20)
    )
    return fig
