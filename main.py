# MIT License
#
# Copyright (c) 2024 www.jeromerajan.com
#
# Author: Jerome Rajan
# Created: 2024
#
# Permission is hereby granted, free of charge, to any person obtaining a copy
# of this software and associated documentation files (the "Software"), to deal
# in the Software without restriction, including without limitation the rights
# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
# copies of the Software, and to permit persons to whom the Software is
# furnished to do so, subject to the following conditions:
#
# The above copyright notice and this permission notice shall be included in all
# copies or substantial portions of the Software.
#
# THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
# IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
# FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
# AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
# LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
# OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
# SOFTWARE.


from elements.executor import SparkExecutorConfig
from utils.utils import *
import elements.visualizations as viz
import streamlit as st
import math
import copy
import random


def main():
    set_page_header_format()

    left, middle, right = st.columns([0.3, 0.4, 0.25])
    left_container = left.container(border=True)
    right_container = right.container(border=True)
    middle_container = middle.container(border=True)
    with left_container:
        st.subheader("Configurations")
        cluster, node, executor, workload = st.tabs(["Cluster", "Node", "Executor", "Workload"])

        # Original configuration
        executor_obj = SparkExecutorConfig(cluster, node, executor)
        executor_obj.configure_cluster()  # Configures cluster settings
        executor_obj.configure_node()  # Configures node settings
        executor_obj.configure_executor()  # Configures executor settings
        with workload:
            input_data_size, tasks_to_core_ratio, complexity_factor, expected_partition_size, disk_spill_sensitivity_factor = configure_workload()
        executor_obj.calculate_recommendations()
        revised_executor_obj = copy.deepcopy(executor_obj)

    st.markdown("""---""")

    with middle_container:
        # Display the checkbox based on the capacity scheduler used
        revise_recommended_configurations = st.checkbox("Tune Configurations?")

        if revise_recommended_configurations:
            revised_memory_column, revised_num_executors_column = st.columns([0.5,0.5])
            with revised_memory_column:
                revised_spark_onheap_memory_raw = st.text_input("Revised spark.executor.memory", value=str(executor_obj.spark_onheap_memory) + 'm')
                revised_spark_onheap_memory = convert_to_megabytes(revised_spark_onheap_memory_raw)
            with revised_num_executors_column:
                revised_spark_num_executors = int(st.number_input("Revised spark.num.executors", value=executor_obj.spark_max_num_executors))
            submit_revisions = st.button("Revise Configurations")
            if submit_revisions:
                revised_executor_obj.calculate_recommendations(custom_spark_num_executors=revised_spark_num_executors, revised=True)

            revised, results = st.tabs(["Optimised/Revised Configurations", "Maxed Out configurations"])
            # Calculate recommendations for original configuration
            #executor_obj.calculate_recommendations(results)
            #revised_executor_obj = copy.deepcopy(executor_obj)
            revised_executor_obj.spark_onheap_memory = revised_spark_onheap_memory
            revised_executor_obj.calculate_recommendations(custom_spark_num_executors=revised_spark_num_executors, revised=True)

        else:
            results, revised = st.tabs(["Maxed Out configurations", " "])
            # Calculate recommendations for original configuration
            #executor_obj.calculate_recommendations(results)

        # Display original recommendations
        if executor_obj.df is not None:
            with results:

                submit_job_button = display_utilisation_scorecard(
                    total_yarn_memory_mb=executor_obj.total_yarn_memory_mb,
                    total_memory_utilised=executor_obj.total_memory_utilised,
                    total_cores_utilised=executor_obj.total_cores_utilised,
                    total_physical_cores=executor_obj.total_physical_cores, key="default")

                write_dataframe(executor_obj.df)

                if submit_job_button:
                    job_submission_display_tabs(executor_obj.df, executor_obj.cluster_name, executor_obj.region)

        # Revised configuration
        if revise_recommended_configurations:
            # revised_executor_obj = copy.deepcopy(executor_obj)

            with revised:
                # Display revised recommendations

                # revised_executor_obj.configure_executor()  # Use the
                # revised spark_onheap_memory

                # Calculate recommendations for revised configuration
                #revised_executor_obj.calculate_recommendations(revised=True)

                if revised_executor_obj.df is not None:

                    submit_job_button_rev = display_utilisation_scorecard(
                        total_yarn_memory_mb=revised_executor_obj.total_yarn_memory_mb,
                        total_memory_utilised=revised_executor_obj.total_memory_utilised,
                        total_cores_utilised=revised_executor_obj.total_cores_utilised,
                        total_physical_cores=revised_executor_obj.total_physical_cores, key="revised")
                    write_dataframe(revised_executor_obj.df)
                    if submit_job_button_rev:
                        # Handle revised job submission logic here
                        job_submission_display_tabs(revised_executor_obj.df, revised_executor_obj.cluster_name,
                                                    revised_executor_obj.region)

    with (right_container):
        st.subheader("Workload Optimization Notes")

        partition_size_based_on_cores = input_data_size / (revised_executor_obj.total_cores_utilised * tasks_to_core_ratio)
        total_num_partitions_based_on_cores = input_data_size / partition_size_based_on_cores
        total_num_partitions_based_on_expected_partition_size = input_data_size / expected_partition_size
        max_partition_size_mb = 1024 # Since recommended max partition size is 1GB

        # Calculate additional executors required if the target partition size exceeds the threshold
        if partition_size_based_on_cores > max_partition_size_mb:
            # Additional executors required to bring the partition size under the threshold
            additional_executors = max(0, math.ceil(input_data_size / (max_partition_size_mb * tasks_to_core_ratio)/revised_executor_obj.spark_executor_cores) - revised_executor_obj.spark_max_num_executors)
        else:
            additional_executors = 0

        additional_workers_required = math.ceil(additional_executors / revised_executor_obj.num_executors_per_node)

        # recommended_executor_memory = expected_partition_size*revised_executor_obj.spark_executor_cores / \
        #                              (revised_executor_obj.spark_memory_fraction*(1 - revised_executor_obj.spark_executor_memory_overhead_percent))

        recommended_executor_memory = math.ceil((((expected_partition_size*executor_obj.spark_executor_cores)*(1-disk_spill_sensitivity_factor) / executor_obj.spark_memory_fraction) + 300) / 1024)
        
        #st.markdown("### Memory Analysis")
        
        # Calculate memory components for visualization
        # We need to recalculate these based on the recommended/revised values to show the breakdown clearly
        # Assuming recommended_executor_memory is the target total on-heap
        
        # Recalculating based on the logic in executor.py for display purposes
        # Note: These are maximizing estimates for the chart
        #rec_onheap_mb = recommended_executor_memory * 1024
        ##rec_reserved = 300
        #rec_usable = rec_onheap_mb - rec_reserved
        #rec_storage = rec_usable * executor_obj.spark_memory_fraction * executor_obj.spark_memory_storage_fraction
        #rec_execution = rec_usable * executor_obj.spark_memory_fraction * (1 - executor_obj.spark_memory_storage_fraction)
        #rec_user = rec_usable * (1 - executor_obj.spark_memory_fraction)
        
        
        #st.markdown("### Memory Breakdown")
        #st.plotly_chart(viz.visualize_memory_breakdown(rec_storage, rec_execution, rec_user, rec_reserved), use_container_width=True)

        with st.expander(f"""Recommended Executor Memory = {round(recommended_executor_memory,2)}g"""):
            st.plotly_chart(viz.visualize_memory_recommendation_story(
                expected_partition_size, 
                executor_obj.spark_executor_cores, 
                disk_spill_sensitivity_factor, 
                executor_obj.spark_memory_fraction
            ), use_container_width=True)
            st.info(f"""
                    - Each partition is expected to be {expected_partition_size} MB large and each executor has {executor_obj.spark_executor_cores} cores
                    - Therefore, each executor must be at least {expected_partition_size}*{executor_obj.spark_executor_cores} MB large = {expected_partition_size*executor_obj.spark_executor_cores} MB
                    - But the executor's memory is split into different regions and only the portion allocated by `spark.execution.memory` is available for partition storage, shuffles, etc.
                    - So each executor must be {expected_partition_size*executor_obj.spark_executor_cores} / {executor_obj.spark_memory_fraction} = {expected_partition_size*executor_obj.spark_executor_cores / executor_obj.spark_memory_fraction} MB
                    - If disk spill is enabled, then the executor's memory is further reduced by {disk_spill_sensitivity_factor*100} % to {math.ceil((expected_partition_size*executor_obj.spark_executor_cores)*(1-disk_spill_sensitivity_factor)/executor_obj.spark_memory_fraction)} MB
                    - Spark also requires the addition of 300 MB reserved memory
                    - So the total `spark.executor.memory` = {math.ceil((expected_partition_size*executor_obj.spark_executor_cores)*(1-disk_spill_sensitivity_factor)/executor_obj.spark_memory_fraction) + 300} MB
                    - Rounding to the nearest GB: spark.executor.memory = {recommended_executor_memory} GB
""")
        
        partition_core_ratio = total_num_partitions_based_on_cores / executor_obj.total_cores_utilised
        
        # Calculate Projected Partition Size based on user's current "Tasks per Core" setting
        # projected_partition_size = input_data_size / (total_cores * tasks_to_core_ratio)
        # This is already calculated as `partition_size_based_on_cores`
        
        projected_partition_size_mb = partition_size_based_on_cores
        
        with st.expander("Expand to understand your partitions better"):
            
            
            # Text-based breakdown for clarity
            st.markdown(f"""
            
            
            **1. Total Cores available**
            > `{executor_obj.num_workers} Workers` × `{executor_obj.num_executors_per_node} Executors/Worker` × `{executor_obj.spark_executor_cores} Cores/Executor` = **{executor_obj.total_cores_utilised} Total Cores**
            
            **2. Target Partition Count**
            > `{executor_obj.total_cores_utilised} Cores` × `{tasks_to_core_ratio} Tasks/Core` = **{total_num_partitions_based_on_cores} Partitions**
            
            **3. Projected Partition Size**
            > `{input_data_size} MB Data` ÷ `{total_num_partitions_based_on_cores} Partitions` = **{projected_partition_size_mb:.2f} MB**
            """)
            if projected_partition_size_mb > 1024:
                 required_ratio_for_1gb = math.ceil(input_data_size / (executor_obj.total_cores_utilised * 1024))
                 
                 st.warning(f"""
                    **⚠️ Partitions are too large ({projected_partition_size_mb:.2f} MB)**
                    Ideal partition size is typically **128MB - 1GB**.
                 """)
                 
                 # Refined Recommendation Logic
                 if required_ratio_for_1gb <= 4:
                     st.info(f"""
                        **Recommendation:**
                        Increase **'Tasks per Core'** from {tasks_to_core_ratio} to **{required_ratio_for_1gb}**.
                        This is safe and will reduce partition size to ~1GB without adding costs.
                     """)
                 else:
                     st.error(f"""
                        **Cluster Capacity Insufficient:**
                        To get partitions under 1GB, you would need a ratio of **{required_ratio_for_1gb}** tasks/core.
                        Values > 4 can cause significant scheduling overhead and latency.
                        
                        **Recommended Action:**
                        **Add More Cores (Executors/Nodes)** to the cluster.
                     """)
                     
                     # Calculate exact expansion needs
                     # Target: 4 tasks/core, 1024MB partitions
                     target_partition_count = math.ceil(input_data_size / 1024)
                     target_total_cores_needed = math.ceil(target_partition_count / 4)
                     missing_cores = target_total_cores_needed - executor_obj.total_cores_utilised
                     
                     if missing_cores > 0:
                         # Calculate effective Spark cores added per node
                         # This ensures accurate scaling recommendations
                         effective_cores_per_node = executor_obj.num_executors_per_node * executor_obj.spark_executor_cores
                         
                         # Fallback if calculation fails (unlikely)
                         if effective_cores_per_node <= 0:
                             effective_cores_per_node = getattr(executor_obj, 'yarn_cpu_vcores', 4)

                         recommended_nodes = math.ceil(missing_cores / effective_cores_per_node)
                         
                         st.error(f"""
                            **Expansion Calculation:**
                            To process this data with a healthy **4 tasks/core** ratio:
                            -   You need **{target_total_cores_needed} Total Cores** (currently {executor_obj.total_cores_utilised}).
                            -   **Add ~{recommended_nodes} Nodes** (based on {effective_cores_per_node} effective cores/node).
                         """)
                         
                         with st.expander("🔎 View Expansion Math Details"):
                             st.markdown(f"""
                             **Formula:**
                             $$
                             \\text{{Missing Cores}} = {target_total_cores_needed} - {executor_obj.total_cores_utilised} = {missing_cores}
                             $$
                             $$
                             \\text{{Effective Cores Per Node}} = \\text{{Executors/Node}} ({executor_obj.num_executors_per_node}) \\times \\text{{Cores/Executor}} ({executor_obj.spark_executor_cores}) = {effective_cores_per_node}
                             $$
                             $$
                             \\text{{Recommended Nodes}} = \\lceil \\frac{{{missing_cores}}}{{{effective_cores_per_node}}} \\rceil = {recommended_nodes}
                             $$
                             """)

            # Logic Check 2: Partitions too small (< 128MB)
            elif projected_partition_size_mb < 128:
                 st.info(f"""
                    **ℹ️ Partitions are relatively small ({projected_partition_size_mb:.2f} MB)**
                    
                    This is generally fine, but if they get too small (< 32MB), you might suffer from scheduling overhead.
                    **Consider decreasing 'Tasks per Core'** to reduce overhead.
                 """)
            
            # Logic Check 3: Just Right
            else:
                 st.success(f"""
                    **✅ Optimal Configuration**
                    
                    Your partition size ({projected_partition_size_mb:.2f} MB) is within the healthy range (128MB - 1GB).
                 """)


        # file_sizes, max_partition_bytes = file_type_workbook(executor_obj, input_data_size)


        

        recommended_node_count_range = math.ceil((total_num_partitions_based_on_cores / 4)) - executor_obj.total_cores_utilised
        # print(recommended_node_count_range)
        recommended_node_count = recommended_node_count_range
        
        # st.markdown("### Partition Optimization")
        

        # if partition_core_ratio < 2 or partition_core_ratio > 4:
        #     st.warning(
        #         f"""
        #         Warning: The current partition-to-core ratio is {partition_core_ratio:.2f}. 
        #         This ratio indicates that there are {total_num_partitions_based_on_cores} partitions relative to the 
        #         {executor_obj.total_cores_utilised} available cores. The recommended range is 2 - 4. 
                                     
        #         **Action Required:** 
        #         Please consider adjusting the number of input files, the size of each partition (`spark.sql.files.maxPartitionBytes`), 
        #         or the cluster configuration (e.g., the number of cores) to bring this ratio within the recommended range. 
        #         This adjustment will help ensure that your Spark job runs efficiently, fully utilizing the available resources 
        #         without incurring unnecessary overhead. Else, consider adding at least {recommended_node_count + 4}  
        #         cores to the cluster. """)
        # else:
        #     st.info(
        #         f"""The current partition-to-core ratio is {partition_core_ratio:.2f} which is within the recommended range""")

        # with st.expander("Click here to read more"):
        #     st.info(f"""
        #             - With an executor memory of {executor_obj.spark_onheap_memory}m and a memory fraction of {executor_obj.spark_memory_fraction}, the maximum
        #             volume that partitions can fit into is {(executor_obj.spark_memory_fraction * executor_obj.spark_onheap_memory)}m.
        #             But since each executor has {executor_obj.spark_executor_cores} cores, each core will be assigned one partition or task. Therefore, the maximum size of
        #             a single partition will be {safe_partition_size/1024/1024}m.
        #             - For your file source, you have set spark.sql.files.maxPartitionBytes to {max_partition_bytes} bytes
        #             - So the size of your partition will be the smaller of the two which is {final_max_partition_size}m
        #
        #
        #         """)

        try:
            exp_num_executors = revised_executor_obj.spark_max_num_executors if revise_recommended_configurations else executor_obj.spark_max_num_executors
            exp_spark_executor_memory = revised_executor_obj.spark_onheap_memory if revise_recommended_configurations else executor_obj.spark_onheap_memory

        except:
            exp_num_executors = executor_obj.spark_max_num_executors
            exp_spark_executor_memory = executor_obj.spark_onheap_memory



        # workload_details_explanation(complexity_factor, executor_obj, exp_num_executors, input_data_size_in_memory)

        learn_more_button_col, onheap_button_col = st.columns(2)

        if learn_more_button_col.button("Click To Learn More"): workload_details_explanation(complexity_factor,
                                                                                             executor_obj,
                                                                                             exp_num_executors,
                                                                                             input_data_size / 1024)
        onheap_button = onheap_button_col.button("Onheap Memory Split")
        if onheap_button:
            try:
                revised_executor_obj.memory_breakdown_guidance()
            except UnboundLocalError as e:
                executor_obj.memory_breakdown_guidance()

    set_footer()





if __name__ == "__main__":
    main()
